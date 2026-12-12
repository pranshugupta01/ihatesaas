import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isTargetId, TARGETS, type TargetId } from '../adapters/types.js';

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
  const res = await runCommandCapture(
    'npm',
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
    const child = spawn(command, args, {
      cwd: options.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: buildChildEnv(),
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
    const child = spawn(command, args, {
      cwd,
      stdio: ['inherit', 'pipe', 'pipe'],
      env: buildChildEnv(),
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
    const child = spawn(command, args, {
      cwd,
      stdio: 'inherit',
      env: extraEnv ? { ...buildChildEnv(), ...extraEnv } : buildChildEnv(),
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve(code ?? 0);
    });
  });
}
