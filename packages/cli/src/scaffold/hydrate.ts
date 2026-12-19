import crypto from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TARGETS, type ScaffoldAsset, type TargetId, type ThemeName } from '../adapters/types.js';

export interface NotificationConfig {
  notifyWebhookUrl?: string;
  telegramBotToken?: string;
  telegramChatId?: string;
  resendApiKey?: string;
  ownerEmail?: string;
}

export interface HydrateOptions {
  target: TargetId;
  outDir: string;
  workerName?: string;
  adminPath?: string;
  adminToken?: string;
  notifications?: NotificationConfig;
  theme: ThemeName;
  seedSql: string;
  assets?: ScaffoldAsset[];
  icalUrl?: string;
  templatesRoot?: string;
}

export interface HydrateResult {
  outDir: string;
  adminToken: string;
  adminPath: string;
  databaseName: string;
  filesWritten: string[];
}

export function generateAdminToken(): string {
  // 24 random bytes -> 32 URL-safe base64url chars
  return crypto.randomBytes(24).toString('base64url').slice(0, 32);
}

const RESERVED_ADMIN_SLUGS = new Set([
  'api',
  'go',
  'f',
  'avatar',
  'favicon.ico',
  'robots.txt',
]);

export function generateAdminPath(): string {
  return `manage-${crypto.randomBytes(4).toString('hex')}`;
}

export function normalizeAdminPath(raw: string): string {
  const cleaned = raw.trim().replace(/^\/+|\/+$/g, '').toLowerCase();
  if (
    !cleaned ||
    !/^[a-z0-9][a-z0-9_-]{1,47}$/.test(cleaned) ||
    RESERVED_ADMIN_SLUGS.has(cleaned)
  ) {
    throw new Error(
      `Invalid admin path "${raw}". Use 2–48 lowercase letters, numbers, hyphens, or underscores (e.g. "manage-4a9f" or "studio").`,
    );
  }
  return cleaned;
}

export function resolveTemplatesRoot(override?: string): string {
  if (override) {
    return path.resolve(override);
  }
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, '../../templates'),
    path.resolve(here, '../../../templates'),
    path.resolve(here, '../../../../templates'),
  ];
  for (const candidate of candidates) {
    if (existsSync(path.join(candidate, '_shared'))) {
      return candidate;
    }
  }
  throw new Error(
    `Could not locate templates/_shared directory. Searched: ${candidates.join(', ')}`,
  );
}

export function normalizeWorkerName(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63);
  if (!cleaned || !/^[a-z0-9][a-z0-9-]*$/.test(cleaned)) {
    throw new Error(
      `Invalid Worker name "${raw}". Use lowercase letters, numbers, and hyphens (e.g. "links" or "my-bio").`,
    );
  }
  return cleaned;
}

export function buildWranglerToml(
  target: TargetId,
  databaseName: string,
  theme: ThemeName = 'midnight-dark',
  workerName?: string,
): string {
  const mainEntry = 'src/index.tsx';
  const resolvedName = normalizeWorkerName(
    workerName ?? TARGETS[target].defaultWorkerName,
  );
  const lines = [
    `name = "${resolvedName}"`,
    `main = "${mainEntry}"`,
    `compatibility_date = "2025-02-01"`,
    `compatibility_flags = ["nodejs_compat"]`,
    '',
    '[vars]',
    `THEME = "${theme}"`,
    '',
    '[[d1_databases]]',
    'binding = "DB"',
    `database_name = "${databaseName}"`,
    'database_id = "REPLACE_WITH_D1_DATABASE_ID"',
    'migrations_dir = "migrations"',
  ];

  if (target === 'linktree') {
    lines.push(
      '',
      '[assets]',
      'directory = "./public"',
      'binding = "ASSETS"',
    );
  }

  if (target === 'uptimerobot') {
    lines.push('', '[triggers]', 'crons = ["*/5 * * * *"]');
  }

  return lines.join('\n') + '\n';
}

export function buildTemplateGitignore(): string {
  return [
    'node_modules/',
    '.wrangler/',
    '.dev.vars',
    '.env',
    '.env.*',
    'dist/',
    '.DS_Store',
  ].join('\n') + '\n';
}

function sanitizeEnvVal(raw?: string): string | undefined {
  const cleaned = raw?.replace(/[\r\n]/g, '').trim();
  return cleaned && cleaned.length > 0 ? cleaned : undefined;
}

export function buildDevVars(
  adminToken: string,
  icalUrl?: string,
  adminPath?: string,
  notifications?: NotificationConfig,
): string {
  const lines = [`ADMIN_TOKEN=${sanitizeEnvVal(adminToken) ?? adminToken}`];
  const entries: Array<[string, string | undefined]> = [
    ['ADMIN_PATH', sanitizeEnvVal(adminPath)],
    ['ICAL_URL', sanitizeEnvVal(icalUrl)],
    ['NOTIFY_WEBHOOK_URL', sanitizeEnvVal(notifications?.notifyWebhookUrl)],
    ['TELEGRAM_BOT_TOKEN', sanitizeEnvVal(notifications?.telegramBotToken)],
    ['TELEGRAM_CHAT_ID', sanitizeEnvVal(notifications?.telegramChatId)],
    ['RESEND_API_KEY', sanitizeEnvVal(notifications?.resendApiKey)],
    ['OWNER_EMAIL', sanitizeEnvVal(notifications?.ownerEmail)],
  ];
  for (const [k, v] of entries) {
    if (v) lines.push(`${k}=${v}`);
  }
  return lines.join('\n') + '\n';
}

function resolveSafeChildPath(rootDir: string, relativePath: string): string {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(resolvedRoot, relativePath);
  if (
    resolvedTarget !== resolvedRoot &&
    !resolvedTarget.startsWith(resolvedRoot + path.sep)
  ) {
    throw new Error(`Unsafe asset path outside output directory: ${relativePath}`);
  }
  return resolvedTarget;
}

async function rewriteSharedImports(
  srcDir: string,
  sharedTargetDir: string,
): Promise<void> {
  if (!existsSync(srcDir)) return;
  const entries = await readdir(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(srcDir, entry.name);
    if (entry.isDirectory()) {
      await rewriteSharedImports(fullPath, sharedTargetDir);
    } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) {
      const content = await readFile(fullPath, 'utf8');
      const relShared = path
        .relative(path.dirname(fullPath), sharedTargetDir)
        .split(path.sep)
        .join('/');
      const updated = content.replace(
        /(['"])(?:\.\.\/)+_shared\//g,
        `$1${relShared}/`,
      );
      if (updated !== content) {
        await writeFile(fullPath, updated, 'utf8');
      }
    }
  }
}

export async function hydrateProject(options: HydrateOptions): Promise<HydrateResult> {
  const templatesRoot = resolveTemplatesRoot(options.templatesRoot);
  const templateDir = path.join(templatesRoot, options.target);
  const sharedDir = path.join(templatesRoot, '_shared');
  const outDir = path.resolve(options.outDir);
  const resolvedWorkerName = normalizeWorkerName(
    options.workerName ?? TARGETS[options.target].defaultWorkerName,
  );
  const databaseName =
    resolvedWorkerName === TARGETS[options.target].defaultWorkerName
      ? `ihatesaas-${options.target}`
      : `ihatesaas-${options.target}-${resolvedWorkerName}`;

  if (!existsSync(sharedDir)) {
    throw new Error(`Shared template directory missing: ${sharedDir}`);
  }
  if (!existsSync(templateDir)) {
    throw new Error(
      `Template for "${options.target}" not found at ${templateDir}.`,
    );
  }

  await mkdir(outDir, { recursive: true });
  await cp(templateDir, outDir, {
    recursive: true,
    force: true,
    filter: (src) =>
      !src.endsWith(`${path.sep}node_modules`) &&
      !src.endsWith(`${path.sep}.wrangler`),
  });
  const outSharedDir = path.join(outDir, '_shared');
  await cp(sharedDir, outSharedDir, {
    recursive: true,
    force: true,
  });
  await rewriteSharedImports(path.join(outDir, 'src'), outSharedDir);

  const migrationsDir = path.join(outDir, 'migrations');
  await mkdir(migrationsDir, { recursive: true });

  const seedPath = path.join(migrationsDir, '0002_seed.sql');
  await writeFile(seedPath, options.seedSql.trimEnd() + '\n', 'utf8');

  const wranglerPath = path.join(outDir, 'wrangler.toml');
  if (!existsSync(wranglerPath)) {
    await writeFile(
      wranglerPath,
      buildWranglerToml(options.target, databaseName, options.theme, options.workerName),
      'utf8',
    );
  }

  const gitignorePath = path.join(outDir, '.gitignore');
  await writeFile(gitignorePath, buildTemplateGitignore(), 'utf8');

  const devVarsPath = path.join(outDir, '.dev.vars');
  let adminToken = options.adminToken?.trim() || generateAdminToken();
  if (adminToken.length < 6) {
    throw new Error('Admin password must be at least 6 characters.');
  }
  let adminPath = options.adminPath
    ? normalizeAdminPath(options.adminPath)
    : generateAdminPath();
  let notifications: NotificationConfig = { ...(options.notifications ?? {}) };
  if (existsSync(devVarsPath)) {
    const existing = await readFile(devVarsPath, 'utf8');
    const readKey = (key: string) => {
      const m = existing.match(new RegExp(`^${key}=(.+)$`, 'm'));
      return m?.[1]?.trim() || undefined;
    };
    if (!options.adminToken) {
      adminToken = readKey('ADMIN_TOKEN') ?? adminToken;
    }
    if (!options.adminPath) {
      const p = readKey('ADMIN_PATH');
      if (p) adminPath = normalizeAdminPath(p);
    }
    notifications = {
      notifyWebhookUrl: notifications.notifyWebhookUrl ?? readKey('NOTIFY_WEBHOOK_URL'),
      telegramBotToken: notifications.telegramBotToken ?? readKey('TELEGRAM_BOT_TOKEN'),
      telegramChatId: notifications.telegramChatId ?? readKey('TELEGRAM_CHAT_ID'),
      resendApiKey: notifications.resendApiKey ?? readKey('RESEND_API_KEY'),
      ownerEmail: notifications.ownerEmail ?? readKey('OWNER_EMAIL'),
    };
  }
  await writeFile(
    devVarsPath,
    buildDevVars(adminToken, options.icalUrl, adminPath, notifications),
    {
      encoding: 'utf8',
      mode: 0o600,
    },
  );
  await chmod(devVarsPath, 0o600);

  const filesWritten = [
    'migrations/0002_seed.sql',
    'wrangler.toml',
    '.gitignore',
    '.dev.vars',
  ];

  if (options.target === 'linktree') {
    await mkdir(path.join(outDir, 'public'), { recursive: true });
  }

  if (options.assets && options.assets.length > 0) {
    for (const asset of options.assets) {
      const targetPath = resolveSafeChildPath(outDir, asset.relativePath);
      await mkdir(path.dirname(targetPath), { recursive: true });
      await writeFile(targetPath, asset.content);
      filesWritten.push(asset.relativePath);
    }
  }

  return {
    outDir,
    adminToken,
    adminPath,
    databaseName,
    filesWritten,
  };
}
