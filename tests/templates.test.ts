import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bitlyAdapter } from '../packages/cli/src/adapters/bitly.js';
import { calendlyAdapter } from '../packages/cli/src/adapters/calendly.js';
import { linktreeAdapter } from '../packages/cli/src/adapters/linktree.js';
import { typeformAdapter } from '../packages/cli/src/adapters/typeform.js';
import { uptimerobotAdapter } from '../packages/cli/src/adapters/uptimerobot.js';
import bitlyApp from '../templates/bitly/src/index.js';
import { parseIcsBusyBlocks } from '../templates/calendly/src/ics.js';
import calendlyApp from '../templates/calendly/src/index.js';
import linktreeApp from '../templates/linktree/src/index.js';
import typeformApp from '../templates/typeform/src/index.js';
import uptimerobotWorker, {
  runMonitorChecks,
} from '../templates/uptimerobot/src/index.js';
import { createSqliteD1Shim } from './helpers/d1-shim.js';

const ADMIN_TOKEN = 'test-admin-token-32-chars-minimum!';

function initSql(target: string): string {
  return readFileSync(
    path.resolve('templates', target, 'migrations', '0001_init.sql'),
    'utf8',
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('templates/linktree', () => {
  it('renders bio page, tracks /go/:id clicks, and protects /admin', async () => {
    const data = await linktreeAdapter.extract({
      demo: true,
      theme: 'midnight-dark',
      outDir: '/tmp/lt',
    });
    const { d1 } = createSqliteD1Shim([
      initSql('linktree'),
      linktreeAdapter.toSeedSql(data),
    ]);
    const env = { DB: d1, ADMIN_TOKEN };

    const home = await linktreeApp.request('/', {}, env);
    expect(home.status).toBe(200);
    const html = await home.text();
    expect(html).toContain('Alex Rivera');
    expect(html).toContain('/go/1');
    expect(html).not.toContain('Manage links');

    const redirect = await linktreeApp.request(
      '/go/1',
      { headers: { Referer: 'https://x.com/' } },
      env,
    );
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get('location')).toBe('https://example.com/');

    const row = await d1
      .prepare('SELECT clicks FROM links WHERE id = 1')
      .first<{ clicks: number }>();
    expect(row?.clicks).toBe(1);

    const unauthWrite = await linktreeApp.request(
      '/api/admin/links',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Evil', url: 'https://evil.test' }),
      },
      env,
    );
    expect(unauthWrite.status).toBe(401);

    const adminPage = await linktreeApp.request(
      '/admin',
      { headers: { Authorization: `Bearer ${ADMIN_TOKEN}` } },
      env,
    );
    expect(adminPage.status).toBe(200);

    const badUrl = await linktreeApp.request(
      '/api/admin/links',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ADMIN_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ title: 'XSS', url: 'javascript:alert(1)' }),
      },
      env,
    );
    expect(badUrl.status).toBe(400);
  });

  it('enforces stealth ADMIN_PATH (404 on /admin) and allows profile editing', async () => {
    const data = await linktreeAdapter.extract({
      demo: true,
      theme: 'midnight-dark',
      outDir: '/tmp/lt-stealth',
    });
    const { d1 } = createSqliteD1Shim([
      initSql('linktree'),
      linktreeAdapter.toSeedSql(data),
    ]);
    const env = { DB: d1, ADMIN_TOKEN, ADMIN_PATH: 'studio-9x2k' };

    const hiddenAdmin = await linktreeApp.request('/admin', {}, env);
    expect(hiddenAdmin.status).toBe(404);

    const hiddenApi = await linktreeApp.request('/api/admin/links', { method: 'POST' }, env);
    expect(hiddenApi.status).toBe(404);

    const stealthUnauth = await linktreeApp.request('/studio-9x2k', {}, env);
    expect(stealthUnauth.status).toBe(302);
    expect(stealthUnauth.headers.get('location')).toBe('/studio-9x2k/login');

    const updateProfile = await linktreeApp.request(
      '/studio-9x2k/api/profile',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ADMIN_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Pranshu Gupta',
          handle: '@pranshu',
          bio: 'Shipping fast',
          theme: 'minimal-light',
        }),
      },
      env,
    );
    expect(updateProfile.status).toBe(200);

    const updatedHome = await linktreeApp.request('/', {}, env);
    const updatedHtml = await updatedHome.text();
    expect(updatedHtml).toContain('Pranshu Gupta');
    expect(updatedHtml).toContain('@pranshu');
    expect(updatedHtml).toContain('Shipping fast');
  });
});

describe('templates/bitly', () => {
  it('redirects 302, logs clicks, generates SVG QR codes, and protects /admin', async () => {
    const data = await bitlyAdapter.extract({
      demo: true,
      theme: 'minimal-light',
      outDir: '/tmp/bitly',
    });
    const { d1 } = createSqliteD1Shim([
      initSql('bitly'),
      bitlyAdapter.toSeedSql(data),
    ]);
    const env = { DB: d1, ADMIN_TOKEN, THEME: 'minimal-light' };

    const redir = await bitlyApp.request('https://go.test/gh', {}, env);
    expect(redir.status).toBe(302);
    expect(redir.headers.get('location')).toBe('https://github.com/example/ihatesaas');

    const row = await d1
      .prepare("SELECT clicks FROM short_links WHERE slug = 'gh'")
      .first<{ clicks: number }>();
    expect(row?.clicks).toBe(1);

    const qr = await bitlyApp.request('https://go.test/gh/qr.svg', {}, env);
    expect(qr.status).toBe(200);
    expect(qr.headers.get('content-type')).toContain('image/svg+xml');
    const svg = await qr.text();
    expect(svg).toContain('<svg');
    expect(svg).toContain('<path');

    const unauth = await bitlyApp.request(
      '/api/admin/links',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug: 'x', long_url: 'https://example.com' }),
      },
      env,
    );
    expect(unauth.status).toBe(401);

    const authedAdmin = await bitlyApp.request(
      '/admin',
      { headers: { Authorization: `Bearer ${ADMIN_TOKEN}` } },
      env,
    );
    expect(authedAdmin.status).toBe(200);
  });
});

describe('templates/uptimerobot', () => {
  it('runs Cron checks, alerts only on transitions, renders 90-day Status Page, and protects /admin', async () => {
    const data = await uptimerobotAdapter.extract({
      demo: true,
      theme: 'midnight-dark',
      outDir: '/tmp/ur',
    });
    const { d1 } = createSqliteD1Shim([
      initSql('uptimerobot'),
      uptimerobotAdapter.toSeedSql(data),
    ]);

    const webhookPayloads: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('hooks.example.test')) {
        webhookPayloads.push(String(init?.body ?? ''));
        return new Response('ok', { status: 200 });
      }
      if (url.includes('cloudflarestatus.com')) {
        return new Response('Cloudflare Systems Operational', { status: 200 });
      }
      if (url.includes('httpbin.org')) {
        return new Response('bad gateway', { status: 502 });
      }
      return new Response('ok', { status: 200 });
    });

    const env = {
      DB: d1,
      ADMIN_TOKEN,
      NOTIFY_WEBHOOK_URL: 'https://hooks.example.test/slack',
    };

    const firstPass = await runMonitorChecks(env);
    expect(firstPass.checked).toBe(3);
    expect(firstPass.transitions).toBe(1);
    expect(webhookPayloads).toHaveLength(1);
    expect(webhookPayloads[0]).toContain('[DOWN]');

    // Second pass with identical results must NOT spam alerts
    const secondPass = await runMonitorChecks(env);
    expect(secondPass.transitions).toBe(0);
    expect(webhookPayloads).toHaveLength(1);

    const page = await uptimerobotWorker.fetch(
      new Request('https://status.test/'),
      env,
      {} as ExecutionContext,
    );
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('Partial System Outage');
    expect(html).toContain('bar-up');
    expect(html).toContain('bar-down');

    const statusJson = await uptimerobotWorker.fetch(
      new Request('https://status.test/api/status.json'),
      env,
      {} as ExecutionContext,
    );
    expect(statusJson.status).toBe(200);
    const json = (await statusJson.json()) as { overall: string; monitors: unknown[] };
    expect(json.overall).toBe('degraded');
    expect(json.monitors).toHaveLength(3);

    const unauth = await uptimerobotWorker.fetch(
      new Request('https://status.test/api/admin/monitors', { method: 'POST' }),
      env,
      {} as ExecutionContext,
    );
    expect(unauth.status).toBe(401);
  });
});

describe('templates/typeform', () => {
  it('renders keyboard flow, validates submissions, stores D1 rows, and exports CSV', async () => {
    const data = await typeformAdapter.extract({
      demo: true,
      theme: 'paper',
      outDir: '/tmp/tf',
    });
    const { d1 } = createSqliteD1Shim([
      initSql('typeform'),
      typeformAdapter.toSeedSql(data),
    ]);
    const env = { DB: d1, ADMIN_TOKEN };

    const root = await typeformApp.request('/', {}, env);
    expect(root.status).toBe(302);
    expect(root.headers.get('location')).toBe('/f/product-feedback');

    const formPage = await typeformApp.request('/f/product-feedback', {}, env);
    expect(formPage.status).toBe(200);
    expect(await formPage.text()).toContain('Product Feedback Survey');

    const invalidSubmit = await typeformApp.request(
      '/api/f/product-feedback/submit',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answers: { f_name: 'Sam', f_email: 'not-an-email' } }),
      },
      env,
    );
    expect(invalidSubmit.status).toBe(400);

    const validSubmit = await typeformApp.request(
      '/api/f/product-feedback/submit',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          answers: {
            f_name: '=SUM(1,2)',
            f_email: 'sam@example.com',
            f_role: 'Indie Founder',
            f_rating: 5,
            f_notes: 'Great UX',
          },
        }),
      },
      env,
    );
    expect(validSubmit.status).toBe(201);

    const unauthCsv = await typeformApp.request(
      '/api/admin/forms/product-feedback/export.csv',
      {},
      env,
    );
    expect(unauthCsv.status).toBe(401);

    const csvRes = await typeformApp.request(
      '/api/admin/forms/product-feedback/export.csv',
      { headers: { Authorization: `Bearer ${ADMIN_TOKEN}` } },
      env,
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get('content-type')).toContain('text/csv');
    const csvText = await csvRes.text();
    expect(csvText).toContain("'=SUM(1,2)");
    expect(csvText).toContain('maya@example.com');
  });
});

describe('templates/calendly', () => {
  it('computes slots, blocks double booking with 409, subtracts .ics RRULE blocks, and serves valid .ics invite', async () => {
    const data = await calendlyAdapter.extract({
      demo: true,
      theme: 'minimal-light',
      outDir: '/tmp/cal',
    });
    const { d1 } = createSqliteD1Shim([
      initSql('calendly'),
      calendlyAdapter.toSeedSql(data),
    ]);

    // Determine next month YYYY-MM so all slots are cleanly in the future
    const now = new Date();
    const nextMonthDate = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
    );
    const nextMonthStr = nextMonthDate.toISOString().slice(0, 7);

    // Mock a weekly recurring .ics block on Mondays at 15:00-16:00 UTC
    const icsFeed = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'DTSTART:20260105T150000Z',
      'DTEND:20260105T160000Z',
      'RRULE:FREQ=WEEKLY;BYDAY=MO',
      'SUMMARY:Weekly Standup',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const blocks = parseIcsBusyBlocks(
      icsFeed,
      Date.UTC(nextMonthDate.getUTCFullYear(), nextMonthDate.getUTCMonth(), 1),
      Date.UTC(nextMonthDate.getUTCFullYear(), nextMonthDate.getUTCMonth() + 1, 1),
    );
    expect(blocks.length).toBeGreaterThanOrEqual(4);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('calendar.test/feed.ics')) {
        return new Response(icsFeed, { status: 200 });
      }
      return new Response('ok', { status: 200 });
    });

    const env = {
      DB: d1,
      ADMIN_TOKEN,
      ICAL_URL: 'https://calendar.test/feed.ics',
    };

    const hub = await calendlyApp.request('/', {}, env);
    expect(hub.status).toBe(200);
    expect(await hub.text()).toContain('30-Min Architecture Review');

    const slotsRes = await calendlyApp.request(
      `/api/slots?slug=deep-dive&month=${nextMonthStr}`,
      {},
      env,
    );
    expect(slotsRes.status).toBe(200);
    const slotsJson = (await slotsRes.json()) as {
      slots: Array<{ startUtc: string; endUtc: string }>;
    };
    expect(slotsJson.slots.length).toBeGreaterThan(5);

    const chosen = slotsJson.slots[0]!;
    const bookRes = await calendlyApp.request(
      '/api/book',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventSlug: 'deep-dive',
          guestName: 'Robin Taylor',
          guestEmail: 'robin@example.com',
          notes: 'Looking forward!',
          startUtc: chosen.startUtc,
        }),
      },
      env,
    );
    expect(bookRes.status).toBe(201);
    const bookJson = (await bookRes.json()) as {
      id: string;
      inviteUrl: string;
      googleCalUrl: string;
    };
    expect(bookJson.googleCalUrl).toContain('calendar.google.com');

    // Subsequent slots call must exclude booked slot
    const slotsAfterRes = await calendlyApp.request(
      `/api/slots?slug=deep-dive&month=${nextMonthStr}`,
      {},
      env,
    );
    const slotsAfter = (await slotsAfterRes.json()) as {
      slots: Array<{ startUtc: string }>;
    };
    expect(slotsAfter.slots.some((s) => s.startUtc === chosen.startUtc)).toBe(false);

    // Double booking same slot must return 409
    const doubleBook = await calendlyApp.request(
      '/api/book',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventSlug: 'deep-dive',
          guestName: 'Second Guest',
          guestEmail: 'second@example.com',
          startUtc: chosen.startUtc,
        }),
      },
      env,
    );
    expect(doubleBook.status).toBe(409);

    // .ics invite download
    const inviteRes = await calendlyApp.request(bookJson.inviteUrl, {}, env);
    expect(inviteRes.status).toBe(200);
    expect(inviteRes.headers.get('content-type')).toContain('text/calendar');
    const inviteBody = await inviteRes.text();
    expect(inviteBody).toContain('BEGIN:VCALENDAR');
    expect(inviteBody).toContain('BEGIN:VEVENT');
    expect(inviteBody).toContain('END:VCALENDAR');

    // Admin auth check
    const unauthCancel = await calendlyApp.request(
      `/api/admin/bookings/${bookJson.id}/cancel`,
      { method: 'POST' },
      env,
    );
    expect(unauthCancel.status).toBe(401);

    const adminView = await calendlyApp.request(
      '/admin',
      { headers: { Authorization: `Bearer ${ADMIN_TOKEN}` } },
      env,
    );
    expect(adminView.status).toBe(200);
    const adminHtml = await adminView.text();
    expect(adminHtml).toContain('Host Settings');
    expect(adminHtml).toContain('copy-ev-btn');

    // Host Settings update in admin
    const hostUpdate = await calendlyApp.request(
      '/api/admin/host',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ADMIN_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Pranshu Host',
          timezone: 'Asia/Kolkata',
          meeting_url: 'https://meet.google.com/abc-defg-hij',
          theme: 'minimal-light',
        }),
      },
      env,
    );
    expect(hostUpdate.status).toBe(200);
    const updatedBookingPage = await calendlyApp.request('/deep-dive', {}, env);
    const bookingHtml = await updatedBookingPage.text();
    expect(bookingHtml).toContain('Pranshu Host');
    expect(bookingHtml).toContain('Video link included');
    expect(bookingHtml).toContain('id="visitor-tz"');
    expect(bookingHtml).toContain('id="fmt-24"');
  });
});
