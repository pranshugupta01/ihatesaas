import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bitlyAdapter } from '../packages/cli/src/adapters/bitly.js';
import { calendlyAdapter } from '../packages/cli/src/adapters/calendly.js';
import {
  linktreeAdapter,
  normalizeLinktreeHandle,
} from '../packages/cli/src/adapters/linktree.js';
import { typeformAdapter } from '../packages/cli/src/adapters/typeform.js';
import {
  MAX_WORKERS_FREE_MONITORS,
  uptimerobotAdapter,
} from '../packages/cli/src/adapters/uptimerobot.js';

const FIXTURES_DIR = path.resolve('tests/fixtures');
const tempDirs: string[] = [];

function fixture(name: string): string {
  return readFileSync(path.join(FIXTURES_DIR, name), 'utf8');
}

function fixturePath(name: string): string {
  return path.join(FIXTURES_DIR, name);
}

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe('Linktree adapter', () => {
  it('normalizes handles and URLs cleanly', () => {
    expect(normalizeLinktreeHandle('alexbuilder')).toBe('alexbuilder');
    expect(normalizeLinktreeHandle('@alexbuilder')).toBe('alexbuilder');
    expect(normalizeLinktreeHandle('https://linktr.ee/alexbuilder/')).toBe('alexbuilder');
  });

  it('extracts __NEXT_DATA__, strips unsafe URLs, downloads avatar, and produces safe SQL', async () => {
    const html = fixture('linktree.html');
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('linktr.ee/alexbuilder')) {
        return new Response(html, { status: 200, headers: { 'Content-Type': 'text/html' } });
      }
      if (url.includes('avatar.png')) {
        return new Response(pngBytes, { status: 200, headers: { 'Content-Type': 'image/png' } });
      }
      return new Response('not found', { status: 404 });
    });

    const data = await linktreeAdapter.extract({
      handleOrUrl: 'https://linktr.ee/alexbuilder',
      theme: 'midnight-dark',
      outDir: '/tmp/out',
    });

    expect(data.profile.handle).toBe('alexbuilder');
    expect(data.profile.title).toBe("Alex's Links");
    expect(data.profile.avatarPath).toBe('/avatar.png');
    expect(data.avatarAsset?.relativePath).toBe('public/avatar.png');
    expect(data.links.map((l) => l.url)).toEqual([
      'https://github.com/alexbuilder',
      'https://example.com/blog',
      'https://x.com/alexbuilder',
    ]);
    expect(data.links.some((l) => l.url.startsWith('javascript:'))).toBe(false);

    const sql = linktreeAdapter.toSeedSql(data);
    expect(sql).toContain("INSERT OR REPLACE INTO profile");
    expect(sql).toContain("Alex''s Links");
    expect(sql).toContain('char(10)');
    expect(sql).not.toContain('javascript:');
  });

  it('falls back to OpenGraph + anchor parser when __NEXT_DATA__ is absent', async () => {
    const html = fixture('linktree-fallback.html');
    const warnings: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('linktr.ee/sam')) {
        return new Response(html, { status: 200 });
      }
      return new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      });
    });

    const data = await linktreeAdapter.extract({
      handleOrUrl: 'sam',
      theme: 'paper',
      outDir: '/tmp/out',
      onWarn: (w) => warnings.push(w),
    });

    expect(warnings.some((w) => w.includes('fallback HTML/OpenGraph'))).toBe(true);
    expect(data.profile.title).toBe('Sam Rivera');
    expect(data.links.map((l) => l.url)).toEqual([
      'https://samrivera.design/',
      'https://youtube.com/@samrivera',
    ]);
  });

  it('produces realistic --demo seed SQL', async () => {
    const data = await linktreeAdapter.extract({
      demo: true,
      theme: 'minimal-light',
      outDir: '/tmp/out',
    });
    expect(data.links.length).toBeGreaterThanOrEqual(3);
    expect(data.avatarAsset?.relativePath).toBe('public/avatar.svg');
    expect(linktreeAdapter.toSeedSql(data)).toContain('INSERT INTO links');
  });
});

describe('Typeform adapter', () => {
  it('extracts forms and responses from Typeform API and degrades exotic fields cleanly', async () => {
    const warnings: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/forms?page_size=50')) {
        return new Response(fixture('typeform-list.json'), { status: 200 });
      }
      if (url.endsWith('/forms/tf_form_1')) {
        return new Response(fixture('typeform-form.json'), { status: 200 });
      }
      if (url.includes('/forms/tf_form_1/responses')) {
        return new Response(fixture('typeform-responses.json'), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    });

    const data = await typeformAdapter.extract({
      token: 'tfp_test_token',
      theme: 'midnight-dark',
      outDir: '/tmp/out',
      selectItems: async (items) => items,
      onWarn: (w) => warnings.push(w),
    });

    expect(data.forms).toHaveLength(1);
    expect(data.forms[0]!.fields.find((f) => f.id === 'fld_4')?.type).toBe('short_text');
    expect(warnings.some((w) => w.includes('degraded to short_text'))).toBe(true);
    expect(data.responses).toHaveLength(1);
    expect(data.responses[0]!.answers.fld_1).toBe("Priya O'Connor");

    const sql = typeformAdapter.toSeedSql(data);
    expect(sql).toContain('INSERT OR REPLACE INTO forms');
    expect(sql).toContain('INSERT OR REPLACE INTO responses');
    expect(sql).toContain("Priya O''Connor");
  });

  it('imports CSV fallback and surfaces actionable 401 message', async () => {
    const csvData = await typeformAdapter.extract({
      filePath: fixturePath('typeform.csv'),
      theme: 'paper',
      outDir: '/tmp/out',
    });
    expect(csvData.forms[0]!.fields.map((f) => f.type)).toEqual([
      'short_text',
      'email',
      'number',
      'yes_no',
    ]);
    expect(csvData.responses).toHaveLength(2);

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('Unauthorized', { status: 401 }));
    await expect(
      typeformAdapter.extract({
        token: 'bad',
        theme: 'midnight-dark',
        outDir: '/tmp/out',
      }),
    ).rejects.toThrow(/Personal Access Token.*--csv/);
  });
});

describe('Bitly adapter', () => {
  it('extracts Bitly API links, preserves custom slugs, avoids reserved routes, and emits DNS tip', async () => {
    const warnings: string[] = [];
    const infos: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/v4/groups')) {
        return new Response(fixture('bitly-groups.json'), { status: 200 });
      }
      if (url.includes('/bitlinks')) {
        return new Response(fixture('bitly-links.json'), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    });

    const data = await bitlyAdapter.extract({
      token: 'bitly_tok',
      theme: 'midnight-dark',
      outDir: '/tmp/out',
      onWarn: (w) => warnings.push(w),
      onInfo: (i) => infos.push(i),
    });

    expect(data.links.map((l) => l.slug)).toEqual(['launch', 'admin-link']);
    expect(data.customDomains).toEqual(['go.example.com']);
    expect(warnings.some((w) => w.includes('conflicts with reserved route'))).toBe(true);
    expect(infos.some((i) => i.includes('go.example.com'))).toBe(true);
    expect(bitlyAdapter.toSeedSql(data)).toContain('INSERT OR REPLACE INTO short_links');
  });

  it('supports Bitly CSV fallback and --demo', async () => {
    const csvData = await bitlyAdapter.extract({
      filePath: fixturePath('bitly.csv'),
      theme: 'minimal-light',
      outDir: '/tmp/out',
    });
    expect(csvData.links.map((l) => l.slug)).toEqual(['docs', 'pricing']);

    const demoData = await bitlyAdapter.extract({
      demo: true,
      theme: 'midnight-dark',
      outDir: '/tmp/out',
    });
    expect(demoData.links.length).toBeGreaterThanOrEqual(3);

    const tmp = await makeTempDir('ihatesaas-bitly-csv-');
    const aliasCsv = path.join(tmp, 'alias.csv');
    await writeFile(
      aliasCsv,
      'Short link,Destination URL,Title\nhttps://bit.ly/launch,https://example.org/launch,Launch\n',
    );
    const aliasData = await bitlyAdapter.extract({
      filePath: aliasCsv,
      theme: 'midnight-dark',
      outDir: '/tmp/out',
    });
    expect(aliasData.links).toHaveLength(1);
    expect(aliasData.links[0]!.slug).toBe('launch');
    expect(aliasData.links[0]!.longUrl).toBe('https://example.org/launch');

    const badCsv = path.join(tmp, 'bad.csv');
    await writeFile(badCsv, 'Foo,Bar\n1,2\n');
    await expect(
      bitlyAdapter.extract({ filePath: badCsv, theme: 'midnight-dark', outDir: '/tmp/out' }),
    ).rejects.toThrow(/Detected columns: \[Foo, Bar\]/);
  });
});

describe('UptimeRobot adapter', () => {
  it('extracts HTTP/HTTPS monitors from v2 API, skips port monitors, and caps at 40 monitors', async () => {
    const warnings: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(fixture('uptimerobot-v2.json'), { status: 200 }),
    );

    const data = await uptimerobotAdapter.extract({
      token: 'ur_readonly_key',
      theme: 'midnight-dark',
      outDir: '/tmp/out',
      onWarn: (w) => warnings.push(w),
    });

    expect(data.monitors).toHaveLength(2);
    expect(warnings.some((w) => w.includes('non-HTTP monitor'))).toBe(true);
    expect(uptimerobotAdapter.toSeedSql(data)).toContain('INSERT INTO monitors');

    const tmp = await makeTempDir('ihatesaas-ur-');
    const manyPath = path.join(tmp, 'many.json');
    const many = Array.from({ length: 45 }, (_, i) => ({
      name: `Site ${i + 1}`,
      url: `https://site${i + 1}.example.com`,
    }));
    await writeFile(manyPath, JSON.stringify(many));

    const capWarnings: string[] = [];
    const capped = await uptimerobotAdapter.extract({
      filePath: manyPath,
      theme: 'midnight-dark',
      outDir: '/tmp/out',
      onWarn: (w) => capWarnings.push(w),
    });
    expect(capped.monitors).toHaveLength(MAX_WORKERS_FREE_MONITORS);
    expect(capped.truncatedCount).toBe(5);
    expect(capWarnings.some((w) => w.includes('capped at 40'))).toBe(true);
  });

  it('supports CSV fallback and --demo', async () => {
    const csvData = await uptimerobotAdapter.extract({
      filePath: fixturePath('uptimerobot.csv'),
      theme: 'paper',
      outDir: '/tmp/out',
    });
    expect(csvData.monitors).toHaveLength(2);
    expect(csvData.monitors[0]!.keyword).toBe('Getting Started');

    const demoData = await uptimerobotAdapter.extract({
      demo: true,
      theme: 'midnight-dark',
      outDir: '/tmp/out',
    });
    expect(demoData.monitors).toHaveLength(3);
  });
});

describe('Calendly adapter', () => {
  it('extracts host, event types, availability rules, and upcoming bookings without leaking ICAL_URL into SQL', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/users/me')) {
        return new Response(fixture('calendly-me.json'), { status: 200 });
      }
      if (url.includes('/event_types')) {
        return new Response(fixture('calendly-event-types.json'), { status: 200 });
      }
      if (url.includes('/user_availability_schedules')) {
        return new Response(fixture('calendly-availability.json'), { status: 200 });
      }
      if (url.includes('/invitees')) {
        return new Response(fixture('calendly-invitees.json'), { status: 200 });
      }
      if (url.includes('/scheduled_events')) {
        return new Response(fixture('calendly-events.json'), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    });

    const secretIcal = 'https://calendar.google.com/calendar/ical/secret/basic.ics';
    const data = await calendlyAdapter.extract({
      token: 'cal_pat_test',
      icalUrl: secretIcal,
      theme: 'midnight-dark',
      outDir: '/tmp/out',
    });

    expect(data.host.name).toBe('Elena Vance');
    expect(data.host.timezone).toBe('America/Los_Angeles');
    expect(data.eventTypes[0]!.slug).toBe('30min');
    expect(data.availabilityRules).toEqual([
      { dayOfWeek: 1, startTime: '09:00', endTime: '17:00' },
      { dayOfWeek: 3, startTime: '10:00', endTime: '16:00' },
    ]);
    expect(data.bookings).toHaveLength(1);
    expect(data.bookings[0]!.guestName).toBe('Casey Morgan');
    expect(data.icalUrl).toBe(secretIcal);

    const sql = calendlyAdapter.toSeedSql(data);
    expect(sql).toContain('INSERT OR REPLACE INTO host_profile');
    expect(sql).toContain('INSERT OR REPLACE INTO event_types');
    expect(sql).toContain('INSERT INTO availability_rules');
    expect(sql).toContain('INSERT OR REPLACE INTO bookings');
    expect(sql).not.toContain(secretIcal);
  });

  it('supports Calendly CSV fallback and --demo', async () => {
    const csvData = await calendlyAdapter.extract({
      filePath: fixturePath('calendly.csv'),
      theme: 'minimal-light',
      outDir: '/tmp/out',
    });
    expect(csvData.eventTypes[0]!.slug).toBe('15-min-sync');
    expect(csvData.bookings).toHaveLength(1);
    expect(csvData.bookings[0]!.guestName).toBe('Sam Lee');

    const demoData = await calendlyAdapter.extract({
      demo: true,
      theme: 'midnight-dark',
      outDir: '/tmp/out',
    });
    expect(demoData.eventTypes.length).toBeGreaterThanOrEqual(2);
    expect(demoData.availabilityRules).toHaveLength(5);

    const tmp = await makeTempDir('ihatesaas-cal-csv-');
    const statusCsv = path.join(tmp, 'status.csv');
    await writeFile(
      statusCsv,
      'Event Type Name,Invitee Name,Invitee Email,Invitee Time Zone,Start Date & Time,status\n' +
        'Intro Call,Guest A,a@example.com,America/New_York,2027-01-10T10:00:00Z,canceled\n' +
        'Intro Call,Guest B,b@example.com,Europe/London,2027-01-11T10:00:00Z,active\n',
    );
    const infos: string[] = [];
    const parsed = await calendlyAdapter.extract({
      filePath: statusCsv,
      theme: 'midnight-dark',
      outDir: '/tmp/out',
      onInfo: (msg) => infos.push(msg),
    });
    expect(parsed.host.timezone).toBe('UTC');
    expect(parsed.bookings).toHaveLength(1);
    expect(parsed.bookings[0]!.guestName).toBe('Guest B');
    expect(infos.some((m) => m.includes('Skipped 1 canceled booking'))).toBe(true);
  });
});
