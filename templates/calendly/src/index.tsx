import { Hono } from 'hono';
import {
  adminBasePath,
  mountAdminArea,
  type AdminAuthBindings,
} from '../../_shared/auth.js';
import { Icon } from '../../_shared/icons.js';
import { sendNotification, type NotifyEnv } from '../../_shared/notify.js';
import { FAVICON_DATA_URI, getSharedCss, resolveTheme } from '../../_shared/themes.js';
import { normalizeSafeHttpUrl } from '../../_shared/url.js';
import {
  fetchIcsBusyBlocks,
  renderInviteIcs,
  type BusyInterval,
} from './ics.js';
import {
  COMMON_TIMEZONES,
  computeAvailableSlots,
  getMonthRangeUtc,
  isValidTimeZone,
  normalizeTimeZone,
  type AvailabilityRuleRow,
} from './slots.js';

export interface CalendlyBindings extends AdminAuthBindings, NotifyEnv {
  DB: D1Database;
  ICAL_URL?: string;
  THEME?: string;
}

interface HostProfileRow {
  id: number;
  name: string;
  timezone: string;
  meeting_url: string | null;
  theme: string | null;
}

interface EventTypeRow {
  id: number;
  slug: string;
  name: string;
  duration_min: number;
  description: string | null;
  meeting_url: string | null;
  is_active: number;
}

interface BookingRow {
  id: string;
  event_slug: string;
  guest_name: string;
  guest_email: string;
  notes: string | null;
  start_utc: string;
  end_utc: string;
  status: string;
  created_at: string;
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const app = new Hono<{ Bindings: CalendlyBindings }>();

async function getHostProfile(db: D1Database): Promise<HostProfileRow> {
  const row = await db
    .prepare('SELECT id, name, timezone, meeting_url, theme FROM host_profile WHERE id = 1')
    .first<HostProfileRow>();
  return row
    ? {
        ...row,
        timezone: normalizeTimeZone(row.timezone),
      }
    : {
        id: 1,
        name: 'Calendar Host',
        timezone: 'UTC',
        meeting_url: null,
        theme: 'midnight-dark',
      };
}

mountAdminArea(
  app,
  {
    appTitle: 'Calendar',
    getTheme: async (c) => {
      const host = await getHostProfile(c.env.DB).catch(() => null);
      return host?.theme ?? c.env.THEME ?? 'midnight-dark';
    },
  },
  (adminApp) => {
    adminApp.get('/', async (c) => {
      const base = adminBasePath(c.env);
      const [host, { results: eventTypes }, { results: rules }, { results: bookings }] =
        await Promise.all([
          getHostProfile(c.env.DB),
          c.env.DB.prepare(
            'SELECT id, slug, name, duration_min, description, meeting_url, is_active FROM event_types ORDER BY id ASC',
          ).all<EventTypeRow>(),
          c.env.DB.prepare(
            'SELECT id, day_of_week, start_time, end_time FROM availability_rules ORDER BY day_of_week ASC, start_time ASC',
          ).all<AvailabilityRuleRow & { id: number }>(),
          c.env.DB.prepare(
            'SELECT id, event_slug, guest_name, guest_email, notes, start_utc, end_utc, status FROM bookings ORDER BY start_utc ASC LIMIT 100',
          ).all<BookingRow>(),
        ]);

      const theme = resolveTheme(host.theme ?? c.env.THEME);
      const origin = new URL(c.req.url).origin;

      return c.html(
        <html lang="en">
          <head>
            <meta charset="utf-8" />
            <meta name="viewport" content="width=device-width, initial-scale=1" />
            <title>Calendar — Admin</title>
            <link rel="icon" href={FAVICON_DATA_URI} />
            <style dangerouslySetInnerHTML={{ __html: getSharedCss(theme) }} />
            <style
              dangerouslySetInnerHTML={{
                __html: `
              .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 20px; }
              .host-grid { display: grid; grid-template-columns: 1fr 1fr 1.2fr 150px auto; gap: 10px; align-items: end; }
              @media (max-width: 820px) { .host-grid { grid-template-columns: 1fr; } }
              @media (max-width: 760px) { .grid-2 { grid-template-columns: 1fr; } }
              .stack { display: grid; gap: 10px; }
            `,
              }}
            />
          </head>
          <body>
            <main class="container" style="max-width:980px;">
              <header class="topbar">
                <div>
                  <h1 style="margin:0;font-size:1.25rem;">Calendar Admin</h1>
                  <div class="muted mono" style="font-size:0.8125rem;">
                    {host.name} · {host.timezone}
                  </div>
                </div>
                <div class="topbar-actions">
                  <a href="/" class="btn btn-sm">Public Booking Hub</a>
                  <form method="post" action={`${base}/logout`}>
                    <button type="submit" class="btn btn-sm">Log out</button>
                  </form>
                </div>
              </header>

              <section class="card" style="margin-bottom:20px;" aria-labelledby="host-heading">
                <h2 id="host-heading" style="margin:0 0 12px;font-size:1rem;">Host Settings &amp; Theme</h2>
                <form method="post" action={`${base}/api/host`} class="host-grid">
                  <div>
                    <label class="label" for="host-name">Host Name</label>
                    <input id="host-name" name="name" type="text" class="input" value={host.name} required />
                  </div>
                  <div>
                    <label class="label" for="host-tz">Timezone</label>
                    <select id="host-tz" name="timezone" class="select">
                      {!COMMON_TIMEZONES.some((tz) => tz.value === host.timezone) ? (
                        <option value={host.timezone} selected>{host.timezone}</option>
                      ) : null}
                      {COMMON_TIMEZONES.map((tz) => (
                        <option key={tz.value} value={tz.value} selected={host.timezone === tz.value}>
                          {tz.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label class="label" for="host-meet">Default Meeting Link</label>
                    <input id="host-meet" name="meeting_url" type="url" class="input mono" value={host.meeting_url ?? ''} placeholder="https://meet.google.com/..." />
                  </div>
                  <div>
                    <label class="label" for="host-theme">Theme</label>
                    <select id="host-theme" name="theme" class="select">
                      <option value="midnight-dark" selected={theme === 'midnight-dark'}>Midnight Dark</option>
                      <option value="minimal-light" selected={theme === 'minimal-light'}>Minimal Light</option>
                      <option value="paper" selected={theme === 'paper'}>Paper</option>
                    </select>
                  </div>
                  <button type="submit" class="btn btn-primary">Save</button>
                </form>
              </section>

              <section class="card" style="margin-bottom:20px;">
                <h2 style="margin:0 0 12px;font-size:1rem;">Upcoming Bookings</h2>
                <div class="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>When (UTC)</th>
                        <th>Event</th>
                        <th>Guest</th>
                        <th>Status</th>
                        <th style="text-align:right;">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bookings.length === 0 ? (
                        <tr>
                          <td colspan={5} class="muted">No bookings yet.</td>
                        </tr>
                      ) : (
                        bookings.map((b) => (
                          <tr key={b.id}>
                            <td class="mono tnum" style="white-space:nowrap;font-size:0.8125rem;">
                              {b.start_utc.slice(0, 16).replace('T', ' ')}
                            </td>
                            <td class="mono">{b.event_slug}</td>
                            <td>
                              <div style="font-weight:600;">{b.guest_name}</div>
                              <div class="muted" style="font-size:0.75rem;">{b.guest_email}</div>
                            </td>
                            <td><span class="badge">{b.status}</span></td>
                            <td style="text-align:right;">
                              {b.status === 'confirmed' ? (
                                <form method="post" action={`${base}/api/bookings/${encodeURIComponent(b.id)}/cancel`}>
                                  <button type="submit" class="btn btn-sm btn-danger">Cancel</button>
                                </form>
                              ) : null}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </section>

              <div class="grid-2">
                <section class="card">
                  <h2 style="margin:0 0 12px;font-size:1rem;">Event Types</h2>
                  <div class="stack" style="margin-bottom:16px;">
                    {eventTypes.map((et) => (
                      <div key={et.id} style="display:flex;justify-content:space-between;align-items:center;gap:8px;border-bottom:1px solid var(--border);padding-bottom:8px;">
                        <div style="min-width:0;">
                          <div style="font-weight:600;">{et.name} <span class="muted mono">({et.duration_min}m)</span></div>
                          <div class="muted mono" style="font-size:0.75rem;">/{et.slug}</div>
                        </div>
                        <div style="display:flex;gap:6px;flex-shrink:0;">
                          <button
                            type="button"
                            class="btn btn-sm copy-ev-btn"
                            data-url={`${origin}/${encodeURIComponent(et.slug)}`}
                            aria-label={`Copy link for ${et.name}`}
                          >
                            <Icon name="copy" size={14} /> <span class="copy-ev-label">Copy</span>
                          </button>
                          <form method="post" action={`${base}/api/event-types/${et.id}/toggle`}>
                            <button type="submit" class="btn btn-sm">
                              {et.is_active === 1 ? 'Active' : 'Paused'}
                            </button>
                          </form>
                          <form method="post" action={`${base}/api/event-types/${et.id}/delete`}>
                            <button type="submit" class="btn btn-sm btn-danger" aria-label={`Delete ${et.name}`}>
                              <Icon name="trash" size={14} />
                            </button>
                          </form>
                        </div>
                      </div>
                    ))}
                  </div>
                  <form method="post" action={`${base}/api/event-types`} class="stack">
                    <input name="name" type="text" class="input" placeholder="Event name (e.g. 20-Min Call)" required />
                    <div style="display:grid;grid-template-columns:1fr 110px;gap:8px;">
                      <input name="slug" type="text" class="input mono" placeholder="20min" required />
                      <input name="duration_min" type="number" class="input tnum" value="30" min="5" max="240" required />
                    </div>
                    <input name="meeting_url" type="url" class="input mono" placeholder="https://meet.jit.si/..." />
                    <button type="submit" class="btn btn-primary">Add Event Type</button>
                  </form>
                </section>

                <section class="card">
                  <h2 style="margin:0 0 12px;font-size:1rem;">Weekly Availability ({host.timezone})</h2>
                  <div class="stack" style="margin-bottom:16px;">
                    {rules.map((r) => (
                      <div key={r.id} style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid var(--border);padding-bottom:6px;font-size:0.875rem;">
                        <span>{DAY_NAMES[r.day_of_week]}</span>
                        <span class="mono tnum">{r.start_time} – {r.end_time}</span>
                        <form method="post" action={`${base}/api/availability/${r.id}/delete`}>
                          <button type="submit" class="btn btn-sm btn-danger" aria-label="Remove rule">
                            <Icon name="trash" size={14} />
                          </button>
                        </form>
                      </div>
                    ))}
                  </div>
                  <form method="post" action={`${base}/api/availability`} style="display:grid;grid-template-columns:1fr 90px 90px auto;gap:8px;align-items:end;">
                    <select name="day_of_week" class="select">
                      {DAY_NAMES.map((name, idx) => (
                        <option key={name} value={idx}>{name}</option>
                      ))}
                    </select>
                    <input name="start_time" type="text" class="input mono" value="09:00" pattern="\d{2}:\d{2}" required />
                    <input name="end_time" type="text" class="input mono" value="17:00" pattern="\d{2}:\d{2}" required />
                    <button type="submit" class="btn btn-primary">Add</button>
                  </form>
                </section>
              </div>
            </main>
            <script
              dangerouslySetInnerHTML={{
                __html: `
              document.querySelectorAll('.copy-ev-btn').forEach((btn) => {
                btn.addEventListener('click', async () => {
                  const url = btn.getAttribute('data-url');
                  if (!url || !navigator.clipboard) return;
                  await navigator.clipboard.writeText(url);
                  const lbl = btn.querySelector('.copy-ev-label');
                  if (lbl) {
                    lbl.textContent = 'Copied';
                    setTimeout(() => { lbl.textContent = 'Copy'; }, 1400);
                  }
                });
              });
            `,
              }}
            />
          </body>
        </html>,
      );
    });

    adminApp.post('/api/host', async (c) => {
      const base = adminBasePath(c.env);
      const isJson = (c.req.header('Content-Type') ?? '').includes('application/json');
      const body = isJson
        ? ((await c.req.json()) as Record<string, unknown>)
        : await c.req.parseBody();
      const current = await getHostProfile(c.env.DB);
      const name =
        typeof body.name === 'string' && body.name.trim()
          ? body.name.trim().slice(0, 120)
          : current.name;
      const rawTz = typeof body.timezone === 'string' ? body.timezone.trim() : '';
      let timezone = current.timezone;
      if (rawTz) {
        if (!isValidTimeZone(rawTz)) {
          const msg = `Invalid timezone "${rawTz}". Use an IANA timezone like Asia/Kolkata, America/New_York, Europe/London, or UTC.`;
          return isJson
            ? c.json({ error: msg }, 400)
            : c.redirect(`${base}?error=${encodeURIComponent(msg)}`, 302);
        }
        timezone = normalizeTimeZone(rawTz);
      }
      const rawUrl = typeof body.meeting_url === 'string' ? body.meeting_url.trim() : '';
      const meetingUrl = rawUrl ? normalizeSafeHttpUrl(rawUrl) : null;
      const theme = resolveTheme(
        typeof body.theme === 'string' ? body.theme : current.theme,
      );

      await c.env.DB.prepare(
        'UPDATE host_profile SET name = ?, timezone = ?, meeting_url = ?, theme = ? WHERE id = 1',
      )
        .bind(name, timezone, meetingUrl, theme)
        .run();

      if (isJson) {
        return c.json({ ok: true, name, timezone, meetingUrl, theme });
      }
      return c.redirect(base, 302);
    });

    adminApp.post('/api/bookings/:id/cancel', async (c) => {
      const base = adminBasePath(c.env);
      const id = c.req.param('id');
      await c.env.DB.prepare("UPDATE bookings SET status = 'cancelled' WHERE id = ?")
        .bind(id)
        .run();
      if ((c.req.header('Accept') ?? '').includes('application/json')) {
        return c.json({ ok: true });
      }
      return c.redirect(base, 302);
    });

    adminApp.post('/api/event-types', async (c) => {
      const base = adminBasePath(c.env);
      const body = await c.req.parseBody();
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const slug = typeof body.slug === 'string' ? body.slug.trim().toLowerCase().replace(/[^a-z0-9-]/g, '-') : '';
      const durationMin = Math.max(5, Math.min(240, Number(body.duration_min ?? 30) || 30));
      const rawUrl = typeof body.meeting_url === 'string' ? body.meeting_url.trim() : '';
      const meetingUrl = rawUrl ? normalizeSafeHttpUrl(rawUrl) : null;

      if (name && slug && slug !== 'admin') {
        await c.env.DB.prepare(
          'INSERT OR REPLACE INTO event_types (slug, name, duration_min, meeting_url, is_active) VALUES (?, ?, ?, ?, 1)',
        )
          .bind(slug, name, durationMin, meetingUrl)
          .run();
      }
      return c.redirect(base, 302);
    });

    adminApp.post('/api/event-types/:id/toggle', async (c) => {
      const base = adminBasePath(c.env);
      const id = Number(c.req.param('id'));
      if (Number.isInteger(id) && id > 0) {
        await c.env.DB.prepare(
          'UPDATE event_types SET is_active = CASE WHEN is_active = 1 THEN 0 ELSE 1 END WHERE id = ?',
        )
          .bind(id)
          .run();
      }
      return c.redirect(base, 302);
    });

    adminApp.post('/api/event-types/:id/delete', async (c) => {
      const base = adminBasePath(c.env);
      const id = Number(c.req.param('id'));
      if (Number.isInteger(id) && id > 0) {
        await c.env.DB.prepare('DELETE FROM event_types WHERE id = ?').bind(id).run();
      }
      return c.redirect(base, 302);
    });

    adminApp.post('/api/availability', async (c) => {
      const base = adminBasePath(c.env);
      const body = await c.req.parseBody();
      const day = Number(body.day_of_week);
      const start = typeof body.start_time === 'string' ? body.start_time.trim() : '';
      const end = typeof body.end_time === 'string' ? body.end_time.trim() : '';
      if (Number.isInteger(day) && day >= 0 && day <= 6 && /^\d{2}:\d{2}$/.test(start) && /^\d{2}:\d{2}$/.test(end)) {
        await c.env.DB.prepare(
          'INSERT INTO availability_rules (day_of_week, start_time, end_time) VALUES (?, ?, ?)',
        )
          .bind(day, start, end)
          .run();
      }
      return c.redirect(base, 302);
    });

    adminApp.post('/api/availability/:id/delete', async (c) => {
      const base = adminBasePath(c.env);
      const id = Number(c.req.param('id'));
      if (Number.isInteger(id) && id > 0) {
        await c.env.DB.prepare('DELETE FROM availability_rules WHERE id = ?').bind(id).run();
      }
      return c.redirect(base, 302);
    });
  },
);

async function loadBusyIntervals(
  env: CalendlyBindings,
  rangeStartMs: number,
  rangeEndMs: number,
): Promise<BusyInterval[]> {
  const startIso = new Date(rangeStartMs).toISOString();
  const endIso = new Date(rangeEndMs).toISOString();

  const [{ results: bookings }, icsBlocks] = await Promise.all([
    env.DB.prepare(
      "SELECT start_utc, end_utc FROM bookings WHERE status = 'confirmed' AND end_utc > ? AND start_utc < ?",
    )
      .bind(startIso, endIso)
      .all<{ start_utc: string; end_utc: string }>(),
    fetchIcsBusyBlocks(env.ICAL_URL, rangeStartMs, rangeEndMs),
  ]);

  const dbBlocks: BusyInterval[] = bookings
    .map((b) => ({
      startMs: Date.parse(b.start_utc),
      endMs: Date.parse(b.end_utc),
    }))
    .filter((b) => Number.isFinite(b.startMs) && Number.isFinite(b.endMs));

  return [...dbBlocks, ...icsBlocks];
}

function buildGoogleCalUrl(input: {
  title: string;
  startUtc: string;
  endUtc: string;
  details: string;
  location: string | null;
}): string {
  const fmt = (iso: string) =>
    new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const u = new URL('https://calendar.google.com/calendar/render');
  u.searchParams.set('action', 'TEMPLATE');
  u.searchParams.set('text', input.title);
  u.searchParams.set('dates', `${fmt(input.startUtc)}/${fmt(input.endUtc)}`);
  u.searchParams.set('details', input.details);
  if (input.location) u.searchParams.set('location', input.location);
  return u.toString();
}

app.get('/', async (c) => {
  const host = await getHostProfile(c.env.DB);
  const theme = resolveTheme(host.theme ?? c.env.THEME);
  const { results: eventTypes } = await c.env.DB.prepare(
    'SELECT id, slug, name, duration_min, description, meeting_url, is_active FROM event_types WHERE is_active = 1 ORDER BY id ASC',
  ).all<EventTypeRow>();

  return c.html(
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{host.name} — Schedule a Meeting</title>
        <link rel="icon" href={FAVICON_DATA_URI} />
        <style dangerouslySetInnerHTML={{ __html: getSharedCss(theme) }} />
        <style
          dangerouslySetInnerHTML={{
            __html: `
          .hub-wrap { max-width: 720px; margin: 0 auto; padding: 48px 16px 64px; }
          .event-grid { display: grid; gap: 12px; margin-top: 24px; }
          .event-card {
            display: flex; align-items: center; justify-content: space-between; gap: 16px;
            text-decoration: none; transition: background-color 150ms ease, border-color 150ms ease;
          }
          .event-card:hover { background: var(--surface-hover); border-color: var(--border-strong); }
        `,
          }}
        />
      </head>
      <body>
        <main class="hub-wrap">
          <header class="topbar">
            <div>
              <h1 style="margin:0;font-size:1.5rem;">{host.name}</h1>
              <div class="muted" style="font-size:0.875rem;display:flex;align-items:center;gap:6px;margin-top:4px;">
                <Icon name="globe" size={14} />
                <span class="mono">{host.timezone}</span>
              </div>
            </div>
          </header>

          <p class="muted" style="margin:0;">
            Select a meeting type below to view available times in your local timezone.
          </p>

          <section class="event-grid" aria-label="Event types">
            {eventTypes.length === 0 ? (
              <div class="card muted">
                No active event types right now.
              </div>
            ) : (
              eventTypes.map((et) => (
                <a
                  key={et.id}
                  href={`/${encodeURIComponent(et.slug)}`}
                  class="card event-card"
                >
                  <div>
                    <div style="font-weight:700;font-size:1.0625rem;">{et.name}</div>
                    {et.description ? (
                      <div class="muted" style="font-size:0.875rem;margin-top:4px;">{et.description}</div>
                    ) : null}
                    <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;">
                      <span class="badge tnum">
                        <Icon name="clock" size={13} /> {et.duration_min} min
                      </span>
                    </div>
                  </div>
                  <Icon name="arrow-right" size={18} />
                </a>
              ))
            )}
          </section>
        </main>
      </body>
    </html>,
  );
});

app.get('/api/slots', async (c) => {
  const slug = c.req.query('slug')?.trim() ?? '';
  const monthStr = c.req.query('month')?.trim() ?? new Date().toISOString().slice(0, 7);
  const match = monthStr.match(/^(\d{4})-(\d{2})$/);
  if (!slug || !match) {
    return c.json({ error: 'Valid slug and month=YYYY-MM are required.' }, 400);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) {
    return c.json({ error: 'Month must be 01..12.' }, 400);
  }

  const eventType = await c.env.DB.prepare(
    'SELECT id, slug, name, duration_min, description, meeting_url, is_active FROM event_types WHERE slug = ? AND is_active = 1',
  )
    .bind(slug)
    .first<EventTypeRow>();
  if (!eventType) {
    return c.json({ error: 'Event type not found' }, 404);
  }

  const [host, { results: rules }] = await Promise.all([
    getHostProfile(c.env.DB),
    c.env.DB.prepare(
      'SELECT day_of_week, start_time, end_time FROM availability_rules ORDER BY day_of_week ASC, start_time ASC',
    ).all<AvailabilityRuleRow>(),
  ]);

  const { rangeStartMs, rangeEndMs } = getMonthRangeUtc(year, month);
  const busyIntervals = await loadBusyIntervals(c.env, rangeStartMs, rangeEndMs);
  const slots = computeAvailableSlots({
    year,
    month,
    durationMin: eventType.duration_min,
    hostTimezone: host.timezone,
    rules,
    busyIntervals,
  });

  return c.json({
    slug: eventType.slug,
    durationMin: eventType.duration_min,
    hostTimezone: host.timezone,
    month: monthStr,
    slots,
  });
});

app.post('/api/book', async (c) => {
  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: 'Invalid JSON payload' }, 400);
  }

  const eventSlug = typeof body.eventSlug === 'string' ? body.eventSlug.trim() : '';
  const guestName = typeof body.guestName === 'string' ? body.guestName.trim() : '';
  const guestEmail = typeof body.guestEmail === 'string' ? body.guestEmail.trim() : '';
  const notes = typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : null;
  const startUtcRaw = typeof body.startUtc === 'string' ? body.startUtc.trim() : '';

  if (!eventSlug) {
    return c.json({ error: 'Please choose a valid meeting type.' }, 400);
  }
  if (!guestName) {
    return c.json({ error: 'Please enter your name.' }, 400);
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guestEmail)) {
    return c.json({ error: 'Please enter a valid email address (for example, you@example.com).' }, 400);
  }
  if (!startUtcRaw) {
    return c.json({ error: 'Please select a date and time slot.' }, 400);
  }

  const startMs = Date.parse(startUtcRaw);
  if (!Number.isFinite(startMs) || startMs <= Date.now()) {
    return c.json({ error: 'Requested slot must be a valid future time.' }, 400);
  }

  const eventType = await c.env.DB.prepare(
    'SELECT id, slug, name, duration_min, description, meeting_url, is_active FROM event_types WHERE slug = ? AND is_active = 1',
  )
    .bind(eventSlug)
    .first<EventTypeRow>();

  if (!eventType) {
    return c.json({ error: 'Event type not found' }, 404);
  }

  const startUtc = new Date(startMs).toISOString();
  const endMs = startMs + eventType.duration_min * 60 * 1000;
  const endUtc = new Date(endMs).toISOString();

  const [host, { results: rules }, busyIntervals] = await Promise.all([
    getHostProfile(c.env.DB),
    c.env.DB.prepare(
      'SELECT day_of_week, start_time, end_time FROM availability_rules',
    ).all<AvailabilityRuleRow>(),
    loadBusyIntervals(
      c.env,
      startMs - 24 * 60 * 60 * 1000,
      endMs + 24 * 60 * 60 * 1000,
    ),
  ]);

  // Verify slot fits host availability & does not collide with D1 bookings or .ics
  const overlapsBusy = busyIntervals.some((b) => startMs < b.endMs && endMs > b.startMs);
  if (overlapsBusy) {
    return c.json({ error: 'This time slot was just booked. Please select another time.' }, 409);
  }

  const hostDateParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: normalizeTimeZone(host.timezone),
    year: 'numeric',
    month: '2-digit',
  })
    .formatToParts(new Date(startMs))
    .reduce<Record<string, string>>((acc, p) => {
      if (p.type !== 'literal') acc[p.type] = p.value;
      return acc;
    }, {});

  const monthSlots = computeAvailableSlots({
    year: Number(hostDateParts.year),
    month: Number(hostDateParts.month),
    durationMin: eventType.duration_min,
    hostTimezone: host.timezone,
    rules,
    busyIntervals,
    nowMs: startMs - 1000,
  });

  if (!monthSlots.some((s) => s.startUtc === startUtc)) {
    return c.json({ error: 'Requested time is outside host availability.' }, 409);
  }

  const bookingId = crypto.randomUUID();
  const insertRes = await c.env.DB.prepare(
    `INSERT INTO bookings (id, event_slug, guest_name, guest_email, notes, start_utc, end_utc, status)
     SELECT ?, ?, ?, ?, ?, ?, ?, 'confirmed'
     WHERE NOT EXISTS (
       SELECT 1 FROM bookings
       WHERE status = 'confirmed' AND start_utc < ? AND end_utc > ?
     )`,
  )
    .bind(bookingId, eventType.slug, guestName, guestEmail, notes, startUtc, endUtc, endUtc, startUtc)
    .run();

  if ((insertRes.meta?.changes ?? 0) === 0) {
    return c.json({ error: 'This time slot was just booked. Please select another time.' }, 409);
  }

  const meetingUrl = eventType.meeting_url || host.meeting_url || null;
  const googleCalUrl = buildGoogleCalUrl({
    title: `${eventType.name} — ${host.name}`,
    startUtc,
    endUtc,
    details: notes ? `Notes: ${notes}` : `Booked with ${host.name}`,
    location: meetingUrl,
  });

  const notifyPromise = sendNotification(c.env, {
    title: `New booking: ${eventType.name}`,
    message: `${guestName} (${guestEmail}) booked ${eventType.name}`,
    fields: [
      { label: 'When (UTC)', value: startUtc },
      ...(notes ? [{ label: 'Notes', value: notes }] : []),
    ],
  });
  let hasCtx = false;
  try {
    c.executionCtx.waitUntil(notifyPromise);
    hasCtx = true;
  } catch {
    hasCtx = false;
  }
  if (!hasCtx) {
    await notifyPromise;
  }

  return c.json(
    {
      id: bookingId,
      eventSlug: eventType.slug,
      eventName: eventType.name,
      startUtc,
      endUtc,
      meetingUrl,
      googleCalUrl,
      inviteUrl: `/api/bookings/${bookingId}/invite.ics`,
    },
    201,
  );
});

app.get('/api/bookings/:id/invite.ics', async (c) => {
  const id = c.req.param('id');
  const booking = await c.env.DB.prepare(
    'SELECT id, event_slug, guest_name, guest_email, notes, start_utc, end_utc, status FROM bookings WHERE id = ?',
  )
    .bind(id)
    .first<BookingRow>();

  if (!booking) {
    return c.notFound();
  }

  const [host, eventType] = await Promise.all([
    getHostProfile(c.env.DB),
    c.env.DB.prepare('SELECT name, meeting_url FROM event_types WHERE slug = ?')
      .bind(booking.event_slug)
      .first<{ name: string; meeting_url: string | null }>(),
  ]);

  const ics = renderInviteIcs({
    id: booking.id,
    eventName: eventType?.name ?? booking.event_slug,
    hostName: host.name,
    guestName: booking.guest_name,
    guestEmail: booking.guest_email,
    notes: booking.notes,
    meetingUrl: eventType?.meeting_url ?? host.meeting_url ?? null,
    startUtc: booking.start_utc,
    endUtc: booking.end_utc,
  });

  const safeId = booking.id.replace(/[^a-zA-Z0-9._-]/g, '-') || 'booking';
  return new Response(ics, {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `attachment; filename="invite-${safeId}.ics"`,
      'X-Content-Type-Options': 'nosniff',
    },
  });
});

// Public 2-column event booking page (`/:slug`)
app.get('/:slug', async (c) => {
  const slug = c.req.param('slug');
  if (slug === 'favicon.ico' || slug === 'robots.txt' || slug === 'admin') return c.notFound();

  const [host, eventType] = await Promise.all([
    getHostProfile(c.env.DB),
    c.env.DB.prepare(
      'SELECT id, slug, name, duration_min, description, meeting_url, is_active FROM event_types WHERE slug = ? AND is_active = 1',
    )
      .bind(slug)
      .first<EventTypeRow>(),
  ]);

  if (!eventType) {
    return c.notFound();
  }

  const theme = resolveTheme(host.theme ?? c.env.THEME);
  const hostInitials = host.name
    .split(/\s+/)
    .map((w) => w[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return c.html(
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{eventType.name} — {host.name}</title>
        <link rel="icon" href={FAVICON_DATA_URI} />
        <style dangerouslySetInnerHTML={{ __html: getSharedCss(theme) }} />
        <style
          dangerouslySetInnerHTML={{
            __html: `
          .cal-shell { max-width: 980px; margin: 0 auto; padding: 48px 18px 72px; }
          .cal-card {
            background: var(--surface); border: 1px solid var(--border);
            border-radius: 18px; box-shadow: var(--shadow); overflow: hidden;
            display: grid; grid-template-columns: 280px 1fr 270px; align-items: stretch;
          }
          .cal-pane { padding: 24px; }
          .cal-pane-info { border-right: 1px solid var(--border); background: var(--surface-elevated); }
          .cal-pane-cal { border-right: 1px solid var(--border); }
          @media (max-width: 880px) {
            .cal-card { grid-template-columns: 1fr; }
            .cal-pane-info, .cal-pane-cal { border-right: none; border-bottom: 1px solid var(--border); }
          }
          .host-chip { display: flex; align-items: center; gap: 10px; margin-bottom: 16px; }
          .host-monogram {
            width: 32px; height: 32px; border-radius: 9999px;
            background: var(--surface-hover); border: 1px solid var(--border-strong);
            display: grid; place-items: center; font-size: 0.75rem; font-weight: 700;
          }
          .meta-list { display: grid; gap: 10px; margin-top: 20px; font-size: 0.8125rem; color: var(--text-muted); }
          .meta-row { display: flex; align-items: center; gap: 9px; }
          .cal-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 18px; }
          .dow-grid, .day-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 6px; text-align: center; }
          .dow-grid { font-size: 0.75rem; color: var(--text-muted); font-weight: 600; margin-bottom: 10px; letter-spacing: 0.03em; }
          .day-btn {
            aspect-ratio: 1; border-radius: 11px; border: 1px solid transparent;
            background: transparent; color: var(--text-muted); font-size: 0.875rem; font-weight: 500; cursor: default;
            transition: background-color 150ms ease, border-color 150ms ease, transform 150ms ease;
          }
          .day-btn.avail {
            background: var(--surface-hover); border-color: var(--border);
            color: var(--text); font-weight: 600; cursor: pointer;
          }
          .day-btn.avail:hover { border-color: var(--border-strong); transform: translateY(-1px); }
          .day-btn.selected { background: var(--accent); color: var(--accent-fg); border-color: transparent; }
          .slot-list {
            display: grid; gap: 8px; max-height: 350px; overflow-y: auto; padding-right: 4px;
            scrollbar-width: thin; scrollbar-color: var(--border-strong) transparent;
          }
          .slot-list::-webkit-scrollbar { width: 6px; }
          .slot-list::-webkit-scrollbar-track { background: transparent; }
          .slot-list::-webkit-scrollbar-thumb { background: var(--border-strong); border-radius: 999px; }
          .slot-btn {
            width: 100%; justify-content: center; border-radius: 10px; min-height: 40px;
            font-family: var(--font-mono); font-size: 0.875rem; font-variant-numeric: tabular-nums;
            background: var(--surface-elevated);
          }
          .slot-btn.selected { background: var(--accent); color: var(--accent-fg); border-color: transparent; }
          .tz-select {
            width: 100%; padding: 4px 8px; border-radius: 8px; border: 1px solid var(--border);
            background: var(--surface); color: var(--text); font-family: var(--font-mono); font-size: 0.75rem;
          }
          .slots-bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 14px; }
          .fmt-toggle { display: inline-flex; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; }
          .fmt-btn {
            border: 0; background: transparent; color: var(--text-muted); padding: 3px 8px;
            font-size: 0.75rem; font-family: var(--font-mono); cursor: pointer;
          }
          .fmt-btn.active { background: var(--surface-hover); color: var(--text); font-weight: 600; }
        `,
          }}
        />
      </head>
      <body>
        <main class="cal-shell">
          <div style="margin-bottom:14px;">
            <a href="/" class="muted" style="text-decoration:none;display:inline-flex;align-items:center;gap:6px;font-size:0.8125rem;font-weight:500;">
              <Icon name="arrow-left" size={14} /> All event types
            </a>
          </div>

          <div class="cal-card" id="booking-app">
            <section class="cal-pane cal-pane-info">
              <div class="host-chip">
                <span class="host-monogram">{hostInitials}</span>
                <span class="muted" style="font-size:0.875rem;font-weight:600;">{host.name}</span>
              </div>
              <h1 style="margin:0 0 10px;font-size:1.375rem;line-height:1.25;">{eventType.name}</h1>
              {eventType.description ? (
                <p class="muted" style="margin:0;font-size:0.875rem;line-height:1.55;">{eventType.description}</p>
              ) : null}
              <div class="meta-list">
                <div class="meta-row">
                  <Icon name="clock" size={15} />
                  <span class="tnum">{eventType.duration_min} min</span>
                </div>
                {(eventType.meeting_url || host.meeting_url) ? (
                  <div class="meta-row">
                    <Icon name="link" size={15} />
                    <span>Video link included</span>
                  </div>
                ) : null}
                <div class="meta-row">
                  <Icon name="globe" size={15} />
                  <label for="visitor-tz" class="sr-only">Your timezone</label>
                  <select id="visitor-tz" class="tz-select" aria-label="Timezone" />
                </div>
              </div>
            </section>

            <section class="cal-pane cal-pane-cal" aria-label="Select a date">
              <div class="cal-head">
                <strong id="month-label" class="tnum" style="font-size:1rem;">Loading...</strong>
                <div style="display:flex;gap:6px;">
                  <button type="button" class="btn btn-sm" id="prev-month" aria-label="Previous month">
                    <Icon name="arrow-left" size={14} />
                  </button>
                  <button type="button" class="btn btn-sm" id="next-month" aria-label="Next month">
                    <Icon name="arrow-right" size={14} />
                  </button>
                </div>
              </div>
              <div class="dow-grid">
                <span>Sun</span><span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span>
              </div>
              <div class="day-grid" id="day-grid" />
            </section>

            <section class="cal-pane" aria-label="Select a time">
              <div class="slots-bar">
                <h2 style="margin:0;font-size:0.9375rem;" id="slots-heading">Available Times</h2>
                <div class="fmt-toggle" role="group" aria-label="Time format">
                  <button type="button" class="fmt-btn active" id="fmt-12">12h</button>
                  <button type="button" class="fmt-btn" id="fmt-24">24h</button>
                </div>
              </div>
              <div class="slot-list" id="slot-list">
                <p class="muted" style="font-size:0.875rem;margin:0;">Loading open times...</p>
              </div>

              <form id="confirm-form" style="display:none;margin-top:16px;border-top:1px solid var(--border);padding-top:14px;">
                <div style="display:grid;gap:10px;">
                  <div>
                    <label class="label" for="guest-name">Your Name</label>
                    <input id="guest-name" type="text" class="input" required />
                  </div>
                  <div>
                    <label class="label" for="guest-email">Email</label>
                    <input id="guest-email" type="email" class="input" required />
                  </div>
                  <div>
                    <label class="label" for="guest-notes">Notes (optional)</label>
                    <textarea id="guest-notes" class="textarea" style="min-height:64px;" />
                  </div>
                  <div id="book-err" class="alert-error" role="alert" style="display:none;" />
                  <button type="submit" class="btn btn-primary" id="book-btn">Confirm Booking</button>
                </div>
              </form>

              <div id="booked-panel" style="display:none;margin-top:14px;" aria-live="polite">
                <div style="display:flex;align-items:center;gap:8px;color:var(--success);font-weight:700;margin-bottom:8px;">
                  <Icon name="check" size={18} /> Booking Confirmed
                </div>
                <p class="muted" id="booked-time" style="font-size:0.875rem;margin:0 0 12px;" />
                <div style="display:grid;gap:8px;">
                  <a id="join-link" class="btn btn-primary" href="#" target="_blank" rel="noopener noreferrer" style="display:none;">
                    <Icon name="arrow-up-right" size={15} /> Join Meeting
                  </a>
                  <a id="ics-link" class="btn btn-primary" href="#">
                    <Icon name="download" size={15} /> Download .ics Invite
                  </a>
                  <a id="gcal-link" class="btn" href="#" target="_blank" rel="noopener noreferrer">
                    <Icon name="calendar" size={15} /> Add to Google Calendar
                  </a>
                </div>
              </div>
            </section>
          </div>
        </main>

        <script
          dangerouslySetInnerHTML={{
            __html: `
          (() => {
            const slug = ${JSON.stringify(eventType.slug).replace(/</g, '\\u003c')};
            const tzSelect = document.getElementById('visitor-tz');
            let visitorTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
            if (visitorTz === 'Asia/Calcutta') visitorTz = 'Asia/Kolkata';
            let use24h = false;

            const tzOptions = ${JSON.stringify(COMMON_TIMEZONES).replace(/</g, '\\u003c')};
            if (!tzOptions.some((t) => t.value === visitorTz)) {
              tzOptions.unshift({ value: visitorTz, label: visitorTz + ' (Detected)' });
            }
            for (const tz of tzOptions) {
              const opt = document.createElement('option');
              opt.value = tz.value;
              opt.textContent = tz.label;
              if (tz.value === visitorTz) opt.selected = true;
              tzSelect.appendChild(opt);
            }

            const monthLabel = document.getElementById('month-label');
            const dayGrid = document.getElementById('day-grid');
            const slotList = document.getElementById('slot-list');
            const slotsHeading = document.getElementById('slots-heading');
            const confirmForm = document.getElementById('confirm-form');
            const bookedPanel = document.getElementById('booked-panel');
            const bookErr = document.getElementById('book-err');
            const fmt12Btn = document.getElementById('fmt-12');
            const fmt24Btn = document.getElementById('fmt-24');

            const now = new Date();
            let viewYear = now.getUTCFullYear();
            let viewMonth = now.getUTCMonth() + 1;
            let rawMonthSlots = [];
            let slotsByDate = new Map();
            let selectedDate = null;
            let selectedSlot = null;

            function pad(n) { return String(n).padStart(2, '0'); }

            function localDateKey(iso) {
              return new Intl.DateTimeFormat('en-CA', { timeZone: visitorTz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
            }

            function localTimeLabel(iso) {
              return new Intl.DateTimeFormat([], { timeZone: visitorTz, hour: '2-digit', minute: '2-digit', hour12: !use24h }).format(new Date(iso));
            }

            function formatDateHeading(dateKey) {
              if (!dateKey) return 'Available Times';
              const parts = dateKey.split('-').map(Number);
              return new Intl.DateTimeFormat([], { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
                .format(new Date(Date.UTC(parts[0], parts[1] - 1, parts[2])));
            }

            function rebuildSlotMap(preserveSelected) {
              slotsByDate = new Map();
              for (const s of rawMonthSlots) {
                const k = localDateKey(s.startUtc);
                if (!slotsByDate.has(k)) slotsByDate.set(k, []);
                slotsByDate.get(k).push(s);
              }
              if (!preserveSelected || !selectedDate || !slotsByDate.has(selectedDate)) {
                const sortedKeys = Array.from(slotsByDate.keys()).sort();
                selectedDate = sortedKeys[0] || null;
                selectedSlot = null;
                confirmForm.style.display = 'none';
              }
              renderCalendar();
              if (selectedDate) {
                renderSlots(selectedDate);
              } else {
                slotsHeading.textContent = 'Available Times';
                slotList.innerHTML = '<p class="muted" style="font-size:0.875rem;margin:0;">No open slots this month.</p>';
              }
            }

            async function loadMonth() {
              const mStr = viewYear + '-' + pad(viewMonth);
              monthLabel.textContent = new Intl.DateTimeFormat([], { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(viewYear, viewMonth - 1, 1)));
              dayGrid.innerHTML = '';
              selectedDate = null;
              selectedSlot = null;
              confirmForm.style.display = 'none';
              const res = await fetch('/api/slots?slug=' + encodeURIComponent(slug) + '&month=' + mStr);
              const data = await res.json();
              rawMonthSlots = data.slots || [];
              rebuildSlotMap(false);
            }

            function renderCalendar() {
              dayGrid.innerHTML = '';
              const firstDow = new Date(Date.UTC(viewYear, viewMonth - 1, 1)).getUTCDay();
              const daysInMonth = new Date(Date.UTC(viewYear, viewMonth, 0)).getUTCDate();
              for (let i = 0; i < firstDow; i++) {
                const empty = document.createElement('span');
                dayGrid.appendChild(empty);
              }
              for (let d = 1; d <= daysInMonth; d++) {
                const key = viewYear + '-' + pad(viewMonth) + '-' + pad(d);
                const hasSlots = slotsByDate.has(key);
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.textContent = String(d);
                btn.className = 'day-btn tnum' + (hasSlots ? ' avail' : '') + (selectedDate === key ? ' selected' : '');
                btn.disabled = !hasSlots;
                if (hasSlots) {
                  btn.addEventListener('click', () => {
                    selectedDate = key;
                    selectedSlot = null;
                    confirmForm.style.display = 'none';
                    renderCalendar();
                    renderSlots(key);
                  });
                }
                dayGrid.appendChild(btn);
              }
            }

            function renderSlots(dateKey) {
              const list = slotsByDate.get(dateKey) || [];
              slotsHeading.textContent = formatDateHeading(dateKey);
              slotList.innerHTML = '';
              if (list.length === 0) {
                slotList.innerHTML = '<p class="muted" style="font-size:0.875rem;margin:0;">No open times.</p>';
                return;
              }
              for (const s of list) {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'btn slot-btn' + (selectedSlot && selectedSlot.startUtc === s.startUtc ? ' selected' : '');
                btn.textContent = localTimeLabel(s.startUtc);
                btn.addEventListener('click', () => {
                  selectedSlot = s;
                  confirmForm.style.display = 'block';
                  renderSlots(dateKey);
                });
                slotList.appendChild(btn);
              }
            }

            tzSelect.addEventListener('change', () => {
              visitorTz = tzSelect.value || 'UTC';
              rebuildSlotMap(false);
            });

            fmt12Btn.addEventListener('click', () => {
              use24h = false;
              fmt12Btn.classList.add('active');
              fmt24Btn.classList.remove('active');
              if (selectedDate) renderSlots(selectedDate);
            });
            fmt24Btn.addEventListener('click', () => {
              use24h = true;
              fmt24Btn.classList.add('active');
              fmt12Btn.classList.remove('active');
              if (selectedDate) renderSlots(selectedDate);
            });

            document.getElementById('prev-month').addEventListener('click', () => {
              viewMonth--;
              if (viewMonth < 1) { viewMonth = 12; viewYear--; }
              loadMonth();
            });
            document.getElementById('next-month').addEventListener('click', () => {
              viewMonth++;
              if (viewMonth > 12) { viewMonth = 1; viewYear++; }
              loadMonth();
            });

            confirmForm.addEventListener('submit', async (e) => {
              e.preventDefault();
              if (!selectedSlot) return;
              bookErr.style.display = 'none';
              const res = await fetch('/api/book', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  eventSlug: slug,
                  guestName: document.getElementById('guest-name').value.trim(),
                  guestEmail: document.getElementById('guest-email').value.trim(),
                  notes: document.getElementById('guest-notes').value.trim(),
                  startUtc: selectedSlot.startUtc,
                }),
              });
              const payload = await res.json().catch(() => ({ error: 'Booking failed' }));
              if (!res.ok) {
                bookErr.textContent = payload.error || 'Booking failed';
                bookErr.style.display = 'block';
                return;
              }
              confirmForm.style.display = 'none';
              slotList.style.display = 'none';
              bookedPanel.style.display = 'block';
              document.getElementById('booked-time').textContent = formatDateHeading(selectedDate) + ' at ' + localTimeLabel(payload.startUtc) + ' (' + visitorTz + ')';
              const joinEl = document.getElementById('join-link');
              if (payload.meetingUrl && /^https?:\\/\\//i.test(payload.meetingUrl)) {
                joinEl.setAttribute('href', payload.meetingUrl);
                joinEl.style.display = 'inline-flex';
                document.getElementById('ics-link').classList.remove('btn-primary');
              }
              document.getElementById('ics-link').setAttribute('href', payload.inviteUrl);
              document.getElementById('gcal-link').setAttribute('href', payload.googleCalUrl);
            });

            loadMonth();
          })();
        `,
          }}
        />
      </body>
    </html>,
  );
});

export default app;
