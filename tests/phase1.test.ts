import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isLikelyPlaceholderUrl,
  stripSurroundingQuotes,
} from '../packages/cli/src/adapters/utils.js';
import { isSafeToDeleteDir } from '../packages/cli/src/commands/delete.js';
import { getPreferredDevPort } from '../packages/cli/src/commands/dev.js';
import {
  assertSupportedNodeVersion,
  canWriteToDirectory,
  checkRuntimeEnvironment,
  discoverExistingProjects,
  extractCreatedDatabaseId,
  extractDatabaseIdFromJson,
  extractDeployedUrl,
  extractDeployedUrlFromOutputFile,
  findFreePort,
  formatNextStepCommands,
  injectDatabaseId,
  isPlaceholderDatabaseId,
  isSupportedNodeVersion,
  parseDevVarsContent,
  parseWranglerTomlContent,
  prepareSpawn,
  quoteShellPath,
} from '../packages/cli/src/commands/wrangler.js';
import {
  calculateSavings,
  renderAsciiReceipt,
  renderSvgReceipt,
} from '../packages/cli/src/receipt/render.js';
import {
  loadReceiptHistory,
  recordDeployment,
  removeDeployment,
} from '../packages/cli/src/receipt/store.js';
import {
  buildWranglerToml,
  hydrateProject,
} from '../packages/cli/src/scaffold/hydrate.js';
import {
  registerAdminAuthRoutes,
  requireAdmin,
  timingSafeEqualStrings,
  type AdminAuthBindings,
} from '../templates/_shared/auth.js';
import { sendNotification } from '../templates/_shared/notify.js';
import { getSharedCss, resolveTheme } from '../templates/_shared/themes.js';
import {
  assertSafeHttpUrl,
  isSafeHttpUrl,
  normalizeSafeHttpUrl,
} from '../templates/_shared/url.js';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  delete process.env.IHATESAAS_HOME;
  vi.restoreAllMocks();
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe('shared url validator', () => {
  it('allows http and https URLs only', () => {
    expect(isSafeHttpUrl('https://example.com/path?a=1')).toBe(true);
    expect(isSafeHttpUrl('http://localhost:8787')).toBe(true);
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isSafeHttpUrl('vbscript:msgbox(1)')).toBe(false);
    expect(isSafeHttpUrl('not-a-url')).toBe(false);
    expect(normalizeSafeHttpUrl('  https://example.com  ')).toBe('https://example.com/');
    expect(() => assertSafeHttpUrl('javascript:void(0)')).toThrow();
  });
});

describe('shared themes', () => {
  it('supports all 3 themes within < 8 KB CSS budget', () => {
    expect(resolveTheme('minimal-light')).toBe('minimal-light');
    expect(resolveTheme('midnight-dark')).toBe('midnight-dark');
    expect(resolveTheme('paper')).toBe('paper');
    expect(resolveTheme('unknown')).toBe('midnight-dark');

    for (const theme of ['minimal-light', 'midnight-dark', 'paper'] as const) {
      const css = getSharedCss(theme);
      expect(Buffer.byteLength(css, 'utf8')).toBeLessThan(8192);
      expect(css).toContain(':focus-visible');
      expect(css).toContain('prefers-reduced-motion');
    }
  });
});

describe('shared auth middleware & routes', () => {
  function createTestApp() {
    const app = new Hono<{ Bindings: AdminAuthBindings }>();
    registerAdminAuthRoutes(app, { appTitle: 'Test App' });
    app.use('/admin', requireAdmin());
    app.use('/api/admin/*', requireAdmin());
    app.get('/admin', (c) => c.text('admin ok'));
    app.post('/api/admin/items', (c) => c.json({ ok: true }, 201));
    app.get('/api/admin/items', (c) => c.json({ items: [] }));
    return app;
  }

  it('compares tokens safely', () => {
    expect(timingSafeEqualStrings('secret123', 'secret123')).toBe(true);
    expect(timingSafeEqualStrings('secret123', 'secret124')).toBe(false);
    expect(timingSafeEqualStrings('short', 'muchlonger')).toBe(false);
    expect(timingSafeEqualStrings('', '')).toBe(false);
  });

  it('protects /admin and /api/admin/* and supports login cookie + bearer auth', async () => {
    const app = createTestApp();
    const env: AdminAuthBindings = { ADMIN_TOKEN: 'super-secret-token-32chars-12345' };

    const unauthPage = await app.request('/admin', {}, env);
    expect(unauthPage.status).toBe(302);
    expect(unauthPage.headers.get('location')).toBe('/admin/login');

    const unauthWrite = await app.request(
      '/api/admin/items',
      { method: 'POST' },
      env,
    );
    expect(unauthWrite.status).toBe(401);

    const unauthApiGet = await app.request('/api/admin/items', {}, env);
    expect(unauthApiGet.status).toBe(401);

    const bearerRes = await app.request(
      '/api/admin/items',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.ADMIN_TOKEN}` },
      },
      env,
    );
    expect(bearerRes.status).toBe(201);

    const badLogin = await app.request(
      '/admin/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'token=wrong-token',
      },
      env,
    );
    expect(badLogin.status).toBe(401);

    const goodLogin = await app.request(
      'https://example.workers.dev/admin/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `token=${encodeURIComponent(env.ADMIN_TOKEN!)}`,
      },
      env,
    );
    expect(goodLogin.status).toBe(302);
    const setCookieHeader = goodLogin.headers.get('set-cookie') ?? '';
    expect(setCookieHeader).toContain('ihatesaas_admin=');
    expect(setCookieHeader).toContain('HttpOnly');
    expect(setCookieHeader).toContain('Secure');

    const cookiePair = setCookieHeader.split(';')[0]!;
    const authedAdmin = await app.request(
      '/admin',
      { headers: { Cookie: cookiePair } },
      env,
    );
    expect(authedAdmin.status).toBe(200);
    expect(await authedAdmin.text()).toBe('admin ok');
    expect(authedAdmin.headers.get('X-Frame-Options')).toBe('DENY');
    expect(authedAdmin.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(authedAdmin.headers.get('Cache-Control')).toBe('no-store');

    const csrfBlocked = await app.request(
      'https://example.workers.dev/api/admin/items',
      {
        method: 'POST',
        headers: {
          Cookie: cookiePair,
          Origin: 'https://evil.example',
        },
      },
      env,
    );
    expect(csrfBlocked.status).toBe(403);

    const secFetchBlocked = await app.request(
      'https://example.workers.dev/api/admin/items',
      {
        method: 'POST',
        headers: {
          Cookie: cookiePair,
          'Sec-Fetch-Site': 'cross-site',
        },
      },
      env,
    );
    expect(secFetchBlocked.status).toBe(403);
  });
});

describe('shared notifier', () => {
  it('sends to Telegram, Discord webhook, and Resend and captures errors gracefully', async () => {
    const calls: Array<{ url: string; body: string }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      calls.push({ url, body: String(init?.body ?? '') });
      if (url.includes('resend.com')) {
        return new Response('server error', { status: 500 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const result = await sendNotification(
      {
        TELEGRAM_BOT_TOKEN: 'bot-tok',
        TELEGRAM_CHAT_ID: '12345',
        NOTIFY_WEBHOOK_URL: 'https://discord.com/api/webhooks/1/abc',
        RESEND_API_KEY: 're_123',
        OWNER_EMAIL: 'owner@example.com',
      },
      {
        title: 'New Booking',
        message: 'Alex booked 30m chat',
        fields: [{ label: 'When', value: '2026-12-10 10:00 UTC' }],
      },
    );

    expect(result.sent).toEqual(expect.arrayContaining(['telegram', 'webhook']));
    expect(result.failures).toEqual([{ channel: 'resend', error: 'HTTP 500' }]);
    const discordCall = calls.find((c) => c.url.includes('discord.com'));
    expect(JSON.parse(discordCall!.body)).toHaveProperty('content');
  });
});

describe('receipt store and renderer', () => {
  it('records history, deduplicates, and renders ASCII + 1200x675 SVG', async () => {
    const home = await makeTempDir('ihatesaas-home-');
    process.env.IHATESAAS_HOME = home;

    expect(await loadReceiptHistory()).toEqual([]);

    await recordDeployment({
      target: 'linktree',
      displayName: 'Linktree',
      monthlyCostUsd: 9,
      deployedUrl: 'https://links.example.workers.dev',
      deployedAt: '2026-12-07T00:00:00.000Z',
    });
    const entries = await recordDeployment({
      target: 'typeform',
      displayName: 'Typeform',
      monthlyCostUsd: 39,
      deployedUrl: 'https://forms.example.workers.dev?<script>',
      deployedAt: '2026-12-07T00:00:00.000Z',
    });

    expect(entries).toHaveLength(2);
    expect(calculateSavings(entries)).toEqual({
      monthlyTotal: 48,
      annualTotal: 576,
    });

    const ascii = renderAsciiReceipt(entries);
    expect(ascii).toContain('IHATESAAS — SAAS KILL RECEIPT');
    expect(ascii).toContain('$48.00/mo');
    expect(ascii).toContain('$576.00/yr');

    const svg = renderSvgReceipt(entries);
    expect(svg).toContain('width="1200" height="675"');
    expect(svg).toContain('npx ihatesaas');
    expect(svg).toContain('$576.00/yr saved');
    expect(svg).not.toContain('<script>');
    expect(svg).toContain('&lt;script&gt;');
  });
});

describe('hydrateProject', () => {
  it('scaffolds self-contained project with _shared, .dev.vars, .gitignore, and seed SQL', async () => {
    const templatesRoot = await makeTempDir('ihatesaas-tpl-');
    const outDir = await makeTempDir('ihatesaas-out-');

    await mkdir(path.join(templatesRoot, '_shared'), { recursive: true });
    await writeFile(path.join(templatesRoot, '_shared', 'url.ts'), 'export const ok = true;\n');
    await mkdir(path.join(templatesRoot, 'linktree', 'migrations'), { recursive: true });
    await writeFile(
      path.join(templatesRoot, 'linktree', 'migrations', '0001_init.sql'),
      'CREATE TABLE profile (id INTEGER PRIMARY KEY);\n',
    );

    const res = await hydrateProject({
      target: 'linktree',
      outDir,
      theme: 'midnight-dark',
      notifications: {
        ownerEmail: 'owner@example.com',
        resendApiKey: 're_test_123',
      },
      seedSql: "INSERT INTO profile (id) VALUES (1);",
      assets: [
        {
          relativePath: 'public/avatar.png',
          content: new Uint8Array([137, 80, 78, 71]),
        },
      ],
      templatesRoot,
    });

    expect(res.adminToken).toHaveLength(32);
    expect(res.adminPath).toMatch(/^manage-[0-9a-f]{8}$/);
    expect(existsSync(path.join(outDir, '_shared', 'url.ts'))).toBe(true);
    expect(existsSync(path.join(outDir, 'migrations', '0001_init.sql'))).toBe(true);
    expect(existsSync(path.join(outDir, 'migrations', '0002_seed.sql'))).toBe(true);
    expect(existsSync(path.join(outDir, 'public', 'avatar.png'))).toBe(true);

    const devVars = await readFile(path.join(outDir, '.dev.vars'), 'utf8');
    expect(devVars).toContain(`ADMIN_TOKEN=${res.adminToken}`);
    expect(devVars).toContain(`ADMIN_PATH=${res.adminPath}`);
    expect(devVars).toContain('OWNER_EMAIL=owner@example.com');
    expect(devVars).toContain('RESEND_API_KEY=re_test_123');

    const gitignore = await readFile(path.join(outDir, '.gitignore'), 'utf8');
    expect(gitignore).toContain('.dev.vars');
    expect(gitignore).toContain('.wrangler/');

    const wranglerToml = await readFile(path.join(outDir, 'wrangler.toml'), 'utf8');
    expect(wranglerToml).toContain('database_name = "ihatesaas-linktree"');
    expect(wranglerToml).toContain('[assets]');

    expect(buildWranglerToml('uptimerobot', 'ihatesaas-uptimerobot')).toContain(
      'crons = ["*/5 * * * *"]',
    );

    const secondOutDir = await makeTempDir('ihatesaas-out2-');
    const secondRes = await hydrateProject({
      target: 'linktree',
      workerName: 'my-second-bio',
      outDir: secondOutDir,
      theme: 'midnight-dark',
      seedSql: '-- seed',
      templatesRoot,
    });
    expect(secondRes.databaseName).toBe('ihatesaas-linktree-my-second-bio');
    expect(existsSync(path.join(secondOutDir, 'public'))).toBe(true);
    const secondToml = await readFile(path.join(secondOutDir, 'wrangler.toml'), 'utf8');
    expect(secondToml).toContain('database_name = "ihatesaas-linktree-my-second-bio"');

    await expect(
      hydrateProject({
        target: 'linktree',
        outDir,
        theme: 'midnight-dark',
        seedSql: '',
        assets: [{ relativePath: '../escape.txt', content: new Uint8Array([1]) }],
        templatesRoot,
      }),
    ).rejects.toThrow(/Unsafe asset path/);
  });
});

describe('wrangler helpers', () => {
  it('parses wrangler.toml, injects D1 id, parses .dev.vars, and extracts deploy URL', () => {
    const toml = buildWranglerToml('bitly', 'ihatesaas-bitly');
    const parsed = parseWranglerTomlContent(toml, '/tmp/my-bitly');
    expect(parsed.name).toBe('go');
    expect(parsed.databaseName).toBe('ihatesaas-bitly');
    expect(parsed.target).toBe('bitly');
    expect(isPlaceholderDatabaseId(parsed.databaseId)).toBe(true);

    const customToml = buildWranglerToml('linktree', 'ihatesaas-linktree', 'midnight-dark', 'bio');
    const parsedCustom = parseWranglerTomlContent(customToml, '/tmp/my-links');
    expect(parsedCustom.name).toBe('bio');
    expect(parsedCustom.target).toBe('linktree');

    const uuid = '123e4567-e89b-12d3-a456-426614174000';
    expect(extractCreatedDatabaseId(`database_id = "${uuid}"`)).toBe(uuid);
    const updated = injectDatabaseId(toml, uuid);
    expect(updated).toContain(`database_id = "${uuid}"`);
    expect(isPlaceholderDatabaseId(parseWranglerTomlContent(updated).databaseId)).toBe(
      false,
    );

    expect(
      parseDevVarsContent('# comment\nADMIN_TOKEN="abc123"\nICAL_URL=https://cal.test/feed.ics\n'),
    ).toEqual({
      ADMIN_TOKEN: 'abc123',
      ICAL_URL: 'https://cal.test/feed.ics',
    });

    expect(
      extractDeployedUrl(
        'Uploaded ihatesaas-bitly (1.2 sec)\nPublished ihatesaas-bitly\n  https://ihatesaas-bitly.myuser.workers.dev\n',
      ),
    ).toBe('https://ihatesaas-bitly.myuser.workers.dev');

    expect(
      extractDatabaseIdFromJson(
        JSON.stringify([
          { name: 'other-db', uuid: '00000000-0000-0000-0000-000000000000' },
          { name: 'ihatesaas-bitly', uuid },
        ]),
        'ihatesaas-bitly',
      ),
    ).toBe(uuid);

    expect(
      extractDeployedUrlFromOutputFile(
        `${JSON.stringify({ type: 'wrangler-session', version: 1 })}\n${JSON.stringify({
          type: 'deploy',
          version: 1,
          targets: ['https://ihatesaas-linktree.demo-sub.workers.dev'],
        })}\n`,
      ),
    ).toBe('https://ihatesaas-linktree.demo-sub.workers.dev');
  });

  it('handles cross-platform spawning, Node version checks, paths, and ports', async () => {
    expect(prepareSpawn('npm', ['install', '--no-audit'], 'win32')).toEqual({
      command: 'npm.cmd install --no-audit',
      args: [],
      shell: true,
    });
    expect(prepareSpawn('C:\\my app\\node_modules\\.bin\\wrangler.cmd', ['dev'], 'win32')).toEqual({
      command: '"C:\\my app\\node_modules\\.bin\\wrangler.cmd" dev',
      args: [],
      shell: true,
    });
    expect(prepareSpawn('/usr/local/bin/wrangler', ['dev'], 'darwin')).toEqual({
      command: '/usr/local/bin/wrangler',
      args: ['dev'],
      shell: false,
    });

    expect(isSupportedNodeVersion('20.20.2')).toBe(false);
    expect(isSupportedNodeVersion('22.18.9')).toBe(false);
    expect(isSupportedNodeVersion('22.19.0')).toBe(true);
    expect(isSupportedNodeVersion('24.21.0')).toBe(true);
    expect(() => assertSupportedNodeVersion('20.20.2')).toThrow(/22\.19\.0/);

    expect(stripSurroundingQuotes('  "C:\\Users\\me\\export.csv"  ')).toBe(
      'C:\\Users\\me\\export.csv',
    );
    expect(stripSurroundingQuotes("'/tmp/my export.json'")).toBe('/tmp/my export.json');

    expect(isLikelyPlaceholderUrl('https://meet.google.com/abc-defg-hij')).toBe(true);
    expect(isLikelyPlaceholderUrl('https://calendar.google.com/calendar/ical/.../basic.ics')).toBe(
      true,
    );
    expect(isLikelyPlaceholderUrl('https://meet.google.com/xyz-uvwx-rst')).toBe(false);

    expect(quoteShellPath('ihatesaas-calendly')).toBe('ihatesaas-calendly');
    expect(quoteShellPath('my app')).toBe('"my app"');
    const nextLines = formatNextStepCommands('/tmp', '/tmp/my app/ihatesaas-calendly', 'dev');
    expect(nextLines).toEqual([
      `cd "${path.join('my app', 'ihatesaas-calendly')}"`,
      'npx ihatesaas dev',
      'npx ihatesaas deploy',
    ]);
    expect(nextLines.every((line) => !line.includes('&&'))).toBe(true);

    const tempDir = await makeTempDir('ihatesaas-write-');
    expect(await canWriteToDirectory(path.join(tempDir, 'nested', 'app'))).toBe(true);

    const port = await findFreePort(8787);
    expect(Number.isInteger(port)).toBe(true);
    expect(port).toBeGreaterThan(0);

    const toolPorts = [
      getPreferredDevPort('linktree'),
      getPreferredDevPort('typeform'),
      getPreferredDevPort('bitly'),
      getPreferredDevPort('uptimerobot'),
      getPreferredDevPort('calendly'),
    ];
    expect(new Set(toolPorts).size).toBe(5);
    expect(getPreferredDevPort(null)).toBe(8787);

    const okEnv = await checkRuntimeEnvironment({
      nodeVersion: '24.21.0',
      getNpmVersion: async () => '11.2.0',
    });
    expect(okEnv.ok).toBe(true);
    expect(okEnv.issues).toHaveLength(0);

    const badEnv = await checkRuntimeEnvironment({
      nodeVersion: '20.18.0',
      getNpmVersion: async () => '8.19.4',
    });
    expect(badEnv.ok).toBe(false);
    expect(badEnv.issues).toHaveLength(2);

    const missingNpm = await checkRuntimeEnvironment({
      nodeVersion: '24.21.0',
      getNpmVersion: async () => null,
    });
    expect(missingNpm.ok).toBe(false);
    expect(missingNpm.issues[0]).toContain('npm was not found');

    // discoverExistingProjects finds child app folders and detects current project dir
    const workspaceDir = await makeTempDir('ihatesaas-discover-');
    const calDir = path.join(workspaceDir, 'ihatesaas-calendly');
    await mkdir(calDir, { recursive: true });
    await writeFile(
      path.join(calDir, 'wrangler.toml'),
      buildWranglerToml('calendly', 'ihatesaas-calendly'),
      'utf8',
    );
    const nonAppDir = path.join(workspaceDir, 'random-folder');
    await mkdir(nonAppDir, { recursive: true });

    const found = await discoverExistingProjects(workspaceDir);
    expect(found).toHaveLength(1);
    expect(found[0]!.target).toBe('calendly');
    expect(found[0]!.isCurrentDir).toBe(false);
    expect(found[0]!.isDeployed).toBe(false);

    const inside = await discoverExistingProjects(calDir);
    expect(inside).toHaveLength(1);
    expect(inside[0]!.isCurrentDir).toBe(true);

    // isSafeToDeleteDir blocks root, home dir, cwd, and ancestors of cwd
    expect(isSafeToDeleteDir('/', '/tmp/app', '/home/user')).toBe(false);
    expect(isSafeToDeleteDir('/home/user', '/tmp/app', '/home/user')).toBe(false);
    expect(isSafeToDeleteDir('/tmp/app', '/tmp/app', '/home/user')).toBe(false);
    expect(isSafeToDeleteDir('/tmp', '/tmp/app', '/home/user')).toBe(false);
    expect(isSafeToDeleteDir('/tmp/app', '/tmp', '/home/user')).toBe(true);

    // removeDeployment deletes only the matching outDir receipt entry
    const prevHome = process.env.IHATESAAS_HOME;
    const histDir = await makeTempDir('ihatesaas-hist-');
    process.env.IHATESAAS_HOME = histDir;
    try {
      await recordDeployment({
        target: 'calendly',
        displayName: 'Calendly',
        monthlyCostUsd: 12,
        deployedUrl: 'https://cal.test.workers.dev',
        outDir: calDir,
      });
      await recordDeployment({
        target: 'bitly',
        displayName: 'Bitly',
        monthlyCostUsd: 10,
        deployedUrl: 'https://go.test.workers.dev',
        outDir: path.join(workspaceDir, 'ihatesaas-bitly'),
      });
      const res = await removeDeployment({ outDir: calDir });
      expect(res.removed).toBe(1);
      expect(res.remaining).toHaveLength(1);
      expect(res.remaining[0]!.target).toBe('bitly');
    } finally {
      if (prevHome === undefined) delete process.env.IHATESAAS_HOME;
      else process.env.IHATESAAS_HOME = prevHome;
    }
  });
});
