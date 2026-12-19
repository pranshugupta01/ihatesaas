import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isTargetId, TARGETS, type TargetId } from '../adapters/types.js';

export const MIN_NODE_MAJOR = 22;
export const MIN_NODE_MINOR = 19;
export const MIN_NPM_MAJOR = 9;

export interface RuntimeEnvironmentReport {
  ok: boolean;
  nodeVersion: string;
  npmVersion: string | null;
  issues: string[];
}

export function parseNodeVersion(version: string): { major: number; minor: number; patch: number } | null {
  const match = version.replace(/^v/, '').match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

export function isSupportedNodeVersion(version = process.versions.node): boolean {
  const parsed = parseNodeVersion(version);
  if (!parsed) return true;
  if (parsed.major > MIN_NODE_MAJOR) return true;
  return parsed.major === MIN_NODE_MAJOR && parsed.minor >= MIN_NODE_MINOR;
}

export function assertSupportedNodeVersion(version = process.versions.node): void {
  if (!isSupportedNodeVersion(version)) {
    throw new Error(
      `ihatesaas requires Node.js >= ${MIN_NODE_MAJOR}.${MIN_NODE_MINOR}.0 (detected v${version}). ` +
        `Cloudflare Wrangler requires Node >= 22.19. Install Node 24 LTS from https://nodejs.org/en/download, reopen your terminal, and try again.`,
    );
  }
}

export async function checkRuntimeEnvironment(opts?: {
  nodeVersion?: string;
  getNpmVersion?: () => Promise<string | null>;
}): Promise<RuntimeEnvironmentReport> {
  const nodeVersion = opts?.nodeVersion ?? process.versions.node;
  const issues: string[] = [];

  if (!isSupportedNodeVersion(nodeVersion)) {
    issues.push(
      `Node.js v${nodeVersion} is too old (requires >= ${MIN_NODE_MAJOR}.${MIN_NODE_MINOR}.0). Install Node 24 LTS from https://nodejs.org/en/download and reopen your terminal.`,
    );
  }

  let npmVersion: string | null = null;
  try {
    if (opts?.getNpmVersion) {
      npmVersion = await opts.getNpmVersion();
    } else {
      const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
      const res = await runCommandCapture(npmCmd, ['--version'], { cwd: process.cwd() });
      npmVersion = res.code === 0 ? res.stdout.trim() || null : null;
    }
  } catch {
    npmVersion = null;
  }

  if (!npmVersion) {
    issues.push(
      `npm was not found on your PATH. Reinstall Node 24 LTS from https://nodejs.org/en/download (includes npm) and reopen your terminal.`,
    );
  } else {
    const parsedNpm = parseNodeVersion(npmVersion);
    if (parsedNpm && parsedNpm.major < MIN_NPM_MAJOR) {
      issues.push(
        `npm v${npmVersion} is too old (requires >= ${MIN_NPM_MAJOR}.0.0). Run "npm install -g npm@latest" or install Node 24 LTS.`,
      );
    }
  }

  return {
    ok: issues.length === 0,
    nodeVersion,
    npmVersion,
    issues,
  };
}

export async function assertRuntimeEnvironment(): Promise<void> {
  const report = await checkRuntimeEnvironment();
  if (!report.ok) {
    throw new Error(
      `Missing or outdated requirements before starting:\n${report.issues.map((i) => `  - ${i}`).join('\n')}`,
    );
  }
}

export function quoteWinArg(arg: string): string {
  if (arg.length === 0) return '""';
  if (!/[\s"&|<>^()]/.test(arg)) return arg;
  return `"${arg.replace(/"/g, '""')}"`;
}

export function prepareSpawn(
  command: string,
  args: string[],
  platform: NodeJS.Platform = process.platform,
): { command: string; args: string[]; shell: boolean } {
  const isWinCmd =
    platform === 'win32' &&
    (/\.(cmd|bat)$/i.test(command) || command === 'npm' || command === 'npx');
  if (!isWinCmd) {
    return { command, args, shell: false };
  }
  const normalizedCommand =
    command === 'npm' ? 'npm.cmd' : command === 'npx' ? 'npx.cmd' : command;
  const fullCommand = [quoteWinArg(normalizedCommand), ...args.map(quoteWinArg)].join(' ');
  return {
    command: fullCommand,
    args: [],
    shell: true,
  };
}

export async function ensureRequiredAssetsDir(project: WranglerProjectConfig): Promise<void> {
  if (project.target === 'linktree') {
    const publicDir = path.join(project.dir, 'public');
    if (!existsSync(publicDir)) {
      await mkdir(publicDir, { recursive: true });
    }
  }
}

export function quoteShellPath(targetPath: string): string {
  if (!/[\s"'$`();&|<>]/.test(targetPath)) return targetPath;
  return `"${targetPath.replace(/"/g, '\\"')}"`;
}

export function formatNextStepCommands(
  cwd: string,
  outDir: string,
  subcommand: 'dev' | 'deploy' = 'dev',
): string[] {
  const relDir = path.relative(cwd, outDir);
  const cdTarget = !relDir ? '.' : relDir.startsWith('..') ? outDir : relDir;
  const lines: string[] = [];
  if (cdTarget !== '.') {
    lines.push(`cd ${quoteShellPath(cdTarget)}`);
  }
  lines.push(`npx ihatesaas ${subcommand}`);
  if (subcommand === 'dev') {
    lines.push('npx ihatesaas deploy');
  }
  return lines;
}

export async function canWriteToDirectory(targetDir: string): Promise<boolean> {
  let probeDir = path.resolve(targetDir);
  while (!existsSync(probeDir)) {
    const parent = path.dirname(probeDir);
    if (parent === probeDir) break;
    probeDir = parent;
  }
  const probeFile = path.join(
    probeDir,
    `.ihatesaas-write-test-${crypto.randomUUID()}.tmp`,
  );
  try {
    await writeFile(probeFile, '', { encoding: 'utf8', mode: 0o600 });
    await rm(probeFile, { force: true });
    return true;
  } catch {
    return false;
  }
}

export async function assertWritableDirectory(targetDir: string): Promise<void> {
  const ok = await canWriteToDirectory(targetDir);
  if (!ok) {
    throw new Error(
      `Cannot write to "${path.resolve(targetDir)}". Choose a writable folder (for example your Documents or Desktop folder) or pass --out <path>.`,
    );
  }
}

function tryListenPort(port: number, host = '127.0.0.1'): Promise<number | null> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.on('error', () => resolve(null));
    server.listen(port, host, () => {
      const address = server.address();
      const boundPort = address && typeof address === 'object' ? address.port : null;
      server.close(() => resolve(boundPort));
    });
  });
}

export async function findFreePort(preferredPort = 8787, maxAttempts = 20): Promise<number> {
  for (let offset = 0; offset < maxAttempts; offset += 1) {
    const port = await tryListenPort(preferredPort + offset);
    if (port !== null) return port;
  }
  const ephemeral = await tryListenPort(0);
  if (ephemeral !== null) return ephemeral;
  return preferredPort;
}

export interface WranglerProjectConfig {
  dir: string;
  tomlPath: string;
  name: string;
  databaseName: string;
  databaseId: string;
  target: TargetId | null;
}

function buildChildEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.npm_config_package;
  delete env.npm_config_yes;
  return env;
}

export function resolveWranglerBin(projectDir: string): {
  command: string;
  baseArgs: string[];
} {
  const binName = process.platform === 'win32' ? 'wrangler.cmd' : 'wrangler';
  const localBin = path.join(projectDir, 'node_modules', '.bin', binName);
  if (existsSync(localBin)) {
    return { command: localBin, baseArgs: [] };
  }
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const rel of [`../../node_modules/.bin/${binName}`, `../../../node_modules/.bin/${binName}`, `../../../../node_modules/.bin/${binName}`]) {
    const candidate = path.resolve(here, rel);
    if (existsSync(candidate)) {
      return { command: candidate, baseArgs: [] };
    }
  }
  return { command: 'npx', baseArgs: ['--yes', 'wrangler'] };
}

export async function ensureProjectDependencies(projectDir: string): Promise<void> {
  const pkgPath = path.join(projectDir, 'package.json');
  const honoDir = path.join(projectDir, 'node_modules', 'hono');
  const binName = process.platform === 'win32' ? 'wrangler.cmd' : 'wrangler';
  const wranglerBin = path.join(projectDir, 'node_modules', '.bin', binName);
  if (!existsSync(pkgPath) || (existsSync(honoDir) && existsSync(wranglerBin))) {
    return;
  }
  console.log('Installing project dependencies (hono + wrangler)...');
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const res = await runCommandCapture(
    npmCmd,
    ['install', '--no-audit', '--no-fund'],
    { cwd: projectDir },
  );
  if (res.code !== 0) {
    throw new Error(
      `Failed to install project dependencies in ${projectDir}:\n${res.stderr || res.stdout}`,
    );
  }
}

export function parseWranglerTomlContent(
  content: string,
  dir = '.',
): WranglerProjectConfig {
  const nameMatch = content.match(/^name\s*=\s*"([^"]+)"/m);
  const dbNameMatch = content.match(/^database_name\s*=\s*"([^"]+)"/m);
  const dbIdMatch = content.match(/^database_id\s*=\s*"([^"]*)"/m);

  const name = nameMatch?.[1]?.trim() ?? 'ihatesaas-app';
  const databaseName = dbNameMatch?.[1]?.trim() ?? name;
  const databaseId = dbIdMatch?.[1]?.trim() ?? '';

  let target: TargetId | null = null;
  const dbCandidate = databaseName.replace(/^ihatesaas-/, '');
  const nameCandidate = name.replace(/^ihatesaas-/, '');
  if (isTargetId(dbCandidate)) {
    target = dbCandidate;
  } else if (isTargetId(nameCandidate)) {
    target = nameCandidate;
  } else {
    const matched = Object.values(TARGETS).find((meta) => meta.defaultWorkerName === name);
    if (matched) {
      target = matched.id;
    }
  }

  return {
    dir: path.resolve(dir),
    tomlPath: path.join(path.resolve(dir), 'wrangler.toml'),
    name,
    databaseName,
    databaseId,
    target,
  };
}

export interface ExistingProjectInfo extends WranglerProjectConfig {
  isCurrentDir: boolean;
  isDeployed: boolean;
}

export async function discoverExistingProjects(baseDir: string): Promise<ExistingProjectInfo[]> {
  const resolvedBase = path.resolve(baseDir);
  const currentToml = path.join(resolvedBase, 'wrangler.toml');
  if (existsSync(currentToml)) {
    const content = await readFile(currentToml, 'utf8');
    const cfg = parseWranglerTomlContent(content, resolvedBase);
    return [
      {
        ...cfg,
        isCurrentDir: true,
        isDeployed: !isPlaceholderDatabaseId(cfg.databaseId),
      },
    ];
  }

  let entries;
  try {
    entries = await readdir(resolvedBase, { withFileTypes: true });
  } catch {
    return [];
  }

  const projects: ExistingProjectInfo[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules') {
      continue;
    }
    const dir = path.join(resolvedBase, entry.name);
    const tomlPath = path.join(dir, 'wrangler.toml');
    if (!existsSync(tomlPath)) continue;
    try {
      const content = await readFile(tomlPath, 'utf8');
      const cfg = parseWranglerTomlContent(content, dir);
      if (cfg.target || entry.name.startsWith('ihatesaas-')) {
        projects.push({
          ...cfg,
          isCurrentDir: false,
          isDeployed: !isPlaceholderDatabaseId(cfg.databaseId),
        });
      }
    } catch {
      // Ignore unreadable directories
    }
  }

  return projects.sort((a, b) => path.basename(a.dir).localeCompare(path.basename(b.dir)));
}

export async function loadWranglerProject(
  dirInput = '.',
): Promise<WranglerProjectConfig> {
  const dir = path.resolve(dirInput);
  const tomlPath = path.join(dir, 'wrangler.toml');
  if (!existsSync(tomlPath)) {
    throw new Error(
      `No wrangler.toml found in ${dir}. Run "npx ihatesaas <target>" first or pass a valid project directory.`,
    );
  }
  const content = await readFile(tomlPath, 'utf8');
  return parseWranglerTomlContent(content, dir);
}

export function isPlaceholderDatabaseId(databaseId: string): boolean {
  return (
    !databaseId ||
    databaseId.startsWith('REPLACE_WITH_') ||
    databaseId === 'local'
  );
}

export function extractCreatedDatabaseId(output: string): string | null {
  const uuidMatch = output.match(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
  );
  return uuidMatch ? uuidMatch[0] : null;
}

export function extractDatabaseIdFromJson(
  jsonText: string,
  databaseName: string,
): string | null {
  try {
    const parsed = JSON.parse(jsonText) as unknown;
    const entries = Array.isArray(parsed) ? parsed : [parsed];
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') continue;
      const obj = entry as Record<string, unknown>;
      const name = typeof obj.name === 'string' ? obj.name : undefined;
      const uuid =
        typeof obj.uuid === 'string'
          ? obj.uuid
          : typeof obj.database_id === 'string'
            ? obj.database_id
            : undefined;
      if (uuid && (!name || name === databaseName)) {
        return extractCreatedDatabaseId(uuid);
      }
    }
  } catch {
    return extractCreatedDatabaseId(jsonText);
  }
  return null;
}

export function injectDatabaseId(tomlContent: string, databaseId: string): string {
  if (/^database_id\s*=\s*"[^"]*"/m.test(tomlContent)) {
    return tomlContent.replace(
      /^database_id\s*=\s*"[^"]*"/m,
      `database_id = "${databaseId}"`,
    );
  }
  return tomlContent.replace(
    /^database_name\s*=\s*"[^"]*"/m,
    (line) => `${line}\ndatabase_id = "${databaseId}"`,
  );
}

export async function updateWranglerDatabaseId(
  tomlPath: string,
  databaseId: string,
): Promise<void> {
  const existing = await readFile(tomlPath, 'utf8');
  const updated = injectDatabaseId(existing, databaseId);
  await writeFile(tomlPath, updated, 'utf8');
}

export function parseDevVarsContent(content: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let val = line.slice(eqIndex + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    vars[key] = val;
  }
  return vars;
}

export async function loadDevVars(
  projectDir: string,
): Promise<Record<string, string>> {
  const devVarsPath = path.join(projectDir, '.dev.vars');
  if (!existsSync(devVarsPath)) {
    return {};
  }
  const content = await readFile(devVarsPath, 'utf8');
  return parseDevVarsContent(content);
}

export function extractDeployedUrl(output: string): string | null {
  const match = output.match(/https:\/\/[a-z0-9.-]+\.workers\.dev\b/i);
  return match ? match[0] : null;
}

export function extractDeployedUrlFromOutputFile(content: string): string | null {
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    try {
      const entry = JSON.parse(line) as { type?: string; targets?: unknown };
      if (entry.type === 'deploy' && Array.isArray(entry.targets)) {
        for (const target of entry.targets) {
          if (typeof target === 'string' && target.startsWith('https://')) {
            return target;
          }
        }
      }
    } catch {
      // Ignore malformed lines and continue
    }
  }
  return extractDeployedUrl(content);
}

export function runCommandCapture(
  command: string,
  args: string[],
  options: { cwd: string; stdinInput?: string },
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const prepared = prepareSpawn(command, args);
    const child = spawn(prepared.command, prepared.args, {
      cwd: options.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: buildChildEnv(),
      shell: prepared.shell,
    });

    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code: code ?? 1, stdout, stderr });
    });

    if (options.stdinInput !== undefined) {
      child.stdin.write(options.stdinInput);
    }
    child.stdin.end();
  });
}

export function runCommandLiveCapture(
  command: string,
  args: string[],
  cwd: string,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const prepared = prepareSpawn(command, args);
    const child = spawn(prepared.command, prepared.args, {
      cwd,
      stdio: ['inherit', 'pipe', 'pipe'],
      env: buildChildEnv(),
      shell: prepared.shell,
    });

    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk: Buffer) => {
      process.stdout.write(chunk);
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      process.stderr.write(chunk);
      stderr += chunk.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

export function runCommandInteractive(
  command: string,
  args: string[],
  cwd: string,
  extraEnv?: Record<string, string>,
): Promise<number> {
  return new Promise((resolve, reject) => {
    const prepared = prepareSpawn(command, args);
    const child = spawn(prepared.command, prepared.args, {
      cwd,
      stdio: 'inherit',
      env: extraEnv ? { ...buildChildEnv(), ...extraEnv } : buildChildEnv(),
      shell: prepared.shell,
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve(code ?? 0);
    });
  });
}
