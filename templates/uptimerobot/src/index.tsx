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

export interface UptimeBindings extends AdminAuthBindings, NotifyEnv {
  DB: D1Database;
  THEME?: string;
}

interface MonitorRow {
  id: number;
  name: string;
  url: string;
  expected_status: number;
  keyword: string | null;
  last_status: string;
  last_latency_ms: number | null;
  last_checked_at: string | null;
}

interface DailyCheckAgg {
  monitor_id: number;
  day: string;
  total: number;
  up_count: number;
  avg_latency: number | null;
}

const MAX_MONITORS = 40;
const app = new Hono<{ Bindings: UptimeBindings }>();

mountAdminArea(
  app,
  {
    appTitle: 'Status',
    getTheme: (c) => c.env.THEME ?? 'midnight-dark',
  },
  (adminApp) => {
    adminApp.get('/', async (c) => {
      const base = adminBasePath(c.env);
      const theme = resolveTheme(c.env.THEME);
      const { results: monitors } = await c.env.DB.prepare(
        'SELECT id, name, url, expected_status, keyword, last_status, last_latency_ms, last_checked_at FROM monitors ORDER BY id ASC',
      ).all<MonitorRow>();
      const errorMsg = c.req.query('error');

      return c.html(
        <html lang="en">
          <head>
            <meta charset="utf-8" />
            <meta name="viewport" content="width=device-width, initial-scale=1" />
            <title>Uptime Monitor — Admin</title>
            <link rel="icon" href={FAVICON_DATA_URI} />
            <style dangerouslySetInnerHTML={{ __html: getSharedCss(theme) }} />
            <style
              dangerouslySetInnerHTML={{
                __html: `
              .add-grid { display: grid; gap: 12px; grid-template-columns: 1.2fr 2fr 0.7fr 1fr auto; align-items: end; }
              @media (max-width: 780px) { .add-grid { grid-template-columns: 1fr; } }
            `,
              }}
            />
          </head>
          <body>
            <main class="container" style="max-width:960px;">
              <header class="topbar">
                <div>
                  <h1 style="margin:0;font-size:1.25rem;">Uptime Monitor Admin</h1>
                  <div class="muted tnum" style="font-size:0.8125rem;">
                    {monitors.length} / {MAX_MONITORS} monitors (1-minute Cron trigger)
                  </div>
                </div>
                <div class="topbar-actions">
                  <form method="post" action={`${base}/api/check`}>
                    <button type="submit" class="btn btn-sm btn-primary">
                      <Icon name="activity" size={14} /> Run Check Now
                    </button>
                  </form>
                  <a href="/" class="btn btn-sm">Status Page</a>
                  <form method="post" action={`${base}/logout`}>
                    <button type="submit" class="btn btn-sm">Log out</button>
                  </form>
                </div>
              </header>

              {errorMsg ? (
                <p class="alert-error" role="alert" style="margin-bottom:16px;">
                  {errorMsg}
                </p>
              ) : null}

              <section class="card" style="margin-bottom:20px;" aria-labelledby="add-mon-heading">
                <h2 id="add-mon-heading" style="margin:0 0 14px;font-size:1rem;">Add HTTP Monitor</h2>
                <form method="post" action={`${base}/api/monitors`} class="add-grid">
                  <div>
                    <label class="label" for="mon-name">Name</label>
                    <input id="mon-name" name="name" type="text" class="input" placeholder="API Gateway" required />
                  </div>
                  <div>
                    <label class="label" for="mon-url">URL</label>
                    <input id="mon-url" name="url" type="url" class="input mono" placeholder="https://api.example.com/health" required />
                  </div>
                  <div>
                    <label class="label" for="mon-status">Status</label>
                    <input id="mon-status" name="expected_status" type="number" class="input tnum" value="200" min="100" max="599" />
                  </div>
                  <div>
                    <label class="label" for="mon-kw">Keyword (opt)</label>
                    <input id="mon-kw" name="keyword" type="text" class="input" placeholder="ok" />
                  </div>
                  <button type="submit" class="btn btn-primary">
                    <Icon name="plus" size={16} /> Add
                  </button>
                </form>
              </section>

              <section class="card">
                <h2 style="margin:0 0 12px;font-size:1rem;">Configured Monitors</h2>
                <div class="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th>URL</th>
                        <th>Status</th>
                        <th>Latency</th>
                        <th style="text-align:right;">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {monitors.length === 0 ? (
                        <tr>
                          <td colspan={5} class="muted">No monitors yet.</td>
                        </tr>
                      ) : (
                        monitors.map((m) => (
                          <tr key={m.id}>
                            <td style="font-weight:600;">{m.name}</td>
                            <td class="mono muted" style="font-size:0.8125rem;">{m.url}</td>
                            <td><span class="badge">{m.last_status}</span></td>
                            <td class="tnum mono muted">
                              {m.last_latency_ms !== null ? `${m.last_latency_ms}ms` : '—'}
                            </td>
                            <td style="text-align:right;">
                              <form method="post" action={`${base}/api/monitors/${m.id}/delete`}>
                                <button type="submit" class="btn btn-sm btn-danger" aria-label={`Delete ${m.name}`}>
                                  <Icon name="trash" size={14} />
                                </button>
                              </form>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </main>
          </body>
        </html>,
      );
    });

    adminApp.post('/api/monitors', async (c) => {
      const base = adminBasePath(c.env);
      const isJson = (c.req.header('Content-Type') ?? '').includes('application/json');
      const body = isJson
        ? ((await c.req.json()) as Record<string, unknown>)
        : await c.req.parseBody();

      const countRow = await c.env.DB.prepare('SELECT COUNT(*) AS cnt FROM monitors').first<{ cnt: number }>();
      if ((countRow?.cnt ?? 0) >= MAX_MONITORS) {
        return isJson
          ? c.json({ error: `Maximum ${MAX_MONITORS} monitors allowed per Worker.` }, 400)
          : c.redirect(`${base}?error=Maximum+40+monitors+reached`, 302);
      }

      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
      const safeUrl = normalizeSafeHttpUrl(rawUrl);
      if (!name || !safeUrl) {
        return isJson
          ? c.json(
              { error: 'Please enter a monitor name and a valid URL starting with http:// or https://.' },
              400,
            )
          : c.redirect(`${base}?error=Please+enter+a+name+and+a+valid+URL`, 302);
      }

      const rawStatus = Number(body.expected_status ?? 200);
      const expectedStatus =
        Number.isInteger(rawStatus) && rawStatus >= 100 && rawStatus <= 599 ? rawStatus : 200;
      const keyword = typeof body.keyword === 'string' && body.keyword.trim() ? body.keyword.trim() : null;

      const res = await c.env.DB.prepare(
        'INSERT INTO monitors (name, url, expected_status, keyword) VALUES (?, ?, ?, ?)',
      )
        .bind(name, safeUrl, expectedStatus, keyword)
        .run();

      if (isJson) {
        return c.json({ ok: true, id: res.meta.last_row_id }, 201);
      }
      return c.redirect(base, 302);
    });

    adminApp.post('/api/monitors/:id/delete', async (c) => {
      const base = adminBasePath(c.env);
      const id = Number(c.req.param('id'));
      if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Invalid ID' }, 400);
      await c.env.DB.batch([
        c.env.DB.prepare('DELETE FROM checks WHERE monitor_id = ?').bind(id),
        c.env.DB.prepare('DELETE FROM monitors WHERE id = ?').bind(id),
      ]);
      if ((c.req.header('Accept') ?? '').includes('application/json')) {
        return c.json({ ok: true });
      }
      return c.redirect(base, 302);
    });

    adminApp.post('/api/check', async (c) => {
      const base = adminBasePath(c.env);
      const result = await runMonitorChecks(c.env);
      if ((c.req.header('Accept') ?? '').includes('application/json')) {
        return c.json({ ok: true, ...result });
      }
      return c.redirect(base, 302);
    });
  },
);

export async function runMonitorChecks(env: UptimeBindings): Promise<{
  checked: number;
  transitions: number;
}> {
  const { results: monitors } = await env.DB.prepare(
    'SELECT id, name, url, expected_status, keyword, last_status FROM monitors ORDER BY id ASC LIMIT ?',
  )
    .bind(MAX_MONITORS)
    .all<MonitorRow>();

  if (monitors.length === 0) {
    return { checked: 0, transitions: 0 };
  }

  const nowIso = new Date().toISOString();
  const statements: D1PreparedStatement[] = [];
  const alerts: Array<Promise<unknown>> = [];
  let transitions = 0;

  await Promise.all(
    monitors.map(async (m) => {
      const safeUrl = normalizeSafeHttpUrl(m.url);
      let isUp = false;
      let statusCode: number | null = null;
      let latencyMs: number | null = null;
      let errorText: string | null = null;

      if (!safeUrl) {
        errorText = 'Invalid URL scheme';
      } else {
        const started = Date.now();
        try {
          const res = await fetch(safeUrl, {
            method: 'GET',
            redirect: 'follow',
            headers: { 'User-Agent': 'ihatesaas-uptime-monitor/1.0' },
            signal: AbortSignal.timeout(8000),
          });
          latencyMs = Math.max(1, Date.now() - started);
          statusCode = res.status;

          if (res.status !== m.expected_status) {
            errorText = `Expected HTTP ${m.expected_status}, got ${res.status}`;
          } else if (m.keyword && m.keyword.trim().length > 0) {
            const body = await res.text();
            if (!body.includes(m.keyword.trim())) {
              errorText = `Keyword "${m.keyword.trim()}" not found`;
            } else {
              isUp = true;
            }
          } else {
            isUp = true;
          }
        } catch (err) {
          latencyMs = Math.max(1, Date.now() - started);
          errorText = err instanceof Error ? err.message : String(err);
        }
      }

      const nextStatus = isUp ? 'up' : 'down';
      statements.push(
        env.DB.prepare(
          'INSERT INTO checks (monitor_id, is_up, status_code, latency_ms, error, checked_at) VALUES (?, ?, ?, ?, ?, ?)',
        ).bind(m.id, isUp ? 1 : 0, statusCode, latencyMs, errorText, nowIso),
      );
      statements.push(
        env.DB.prepare(
          'UPDATE monitors SET last_status = ?, last_latency_ms = ?, last_checked_at = ? WHERE id = ?',
        ).bind(nextStatus, latencyMs, nowIso, m.id),
      );

      const becameDown =
        (m.last_status === 'up' || m.last_status === 'unknown') && nextStatus === 'down';
      const recovered = m.last_status === 'down' && nextStatus === 'up';

      if (becameDown || recovered) {
        transitions++;
        alerts.push(
          sendNotification(env, {
            title: becameDown
              ? `[DOWN] ${m.name}`
              : `[RECOVERED] ${m.name}`,
            message: becameDown
              ? `${m.name} (${m.url}) failed check: ${errorText ?? 'unknown error'}`
              : `${m.name} (${m.url}) is back up (${latencyMs ?? 0}ms).`,
            fields: [
              { label: 'Status', value: nextStatus.toUpperCase() },
              ...(statusCode !== null
                ? [{ label: 'HTTP Status', value: String(statusCode) }]
                : []),
            ],
          }),
        );
      }
    }),
  );

  // Prune checks older than 90 days to keep D1 footprint tiny
  statements.push(
    env.DB.prepare(
      "DELETE FROM checks WHERE checked_at < datetime('now', '-90 days')",
    ),
  );

  await env.DB.batch(statements);
  await Promise.all(alerts);

  return { checked: monitors.length, transitions };
}

function getLast90Days(): string[] {
  const days: string[] = [];
  const now = new Date();
  for (let i = 89; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
    days.push(d.toISOString().slice(0, 10));
  }
  return days;
}

async function loadStatusData(db: D1Database) {
  const [{ results: monitors }, { results: aggs }] = await Promise.all([
    db
      .prepare(
        'SELECT id, name, url, expected_status, keyword, last_status, last_latency_ms, last_checked_at FROM monitors ORDER BY id ASC',
      )
      .all<MonitorRow>(),
    db
      .prepare(
        "SELECT monitor_id, substr(checked_at, 1, 10) AS day, COUNT(*) AS total, SUM(is_up) AS up_count, ROUND(AVG(latency_ms)) AS avg_latency FROM checks WHERE checked_at >= datetime('now', '-90 days') GROUP BY monitor_id, day",
      )
      .all<DailyCheckAgg>(),
  ]);

  const byMonitor = new Map<number, Map<string, DailyCheckAgg>>();
  for (const row of aggs) {
    let map = byMonitor.get(row.monitor_id);
    if (!map) {
      map = new Map();
      byMonitor.set(row.monitor_id, map);
    }
    map.set(row.day, row);
  }

  const days = getLast90Days();
  const enriched = monitors.map((m) => {
    const dayMap = byMonitor.get(m.id) ?? new Map<string, DailyCheckAgg>();
    let totalChecks = 0;
    let totalUp = 0;
    let latencySum = 0;
    let latencyCount = 0;

    const bars = days.map((day) => {
      const agg = dayMap.get(day);
      if (!agg || agg.total === 0) {
        return { day, state: 'empty' as const, label: `${day}: No data` };
      }
      totalChecks += agg.total;
      totalUp += agg.up_count;
      if (agg.avg_latency !== null) {
        latencySum += agg.avg_latency;
        latencyCount++;
      }
      const pct = Math.round((agg.up_count / agg.total) * 100);
      const state =
        agg.up_count === agg.total
          ? ('up' as const)
          : agg.up_count === 0
            ? ('down' as const)
            : ('degraded' as const);
      return {
        day,
        state,
        label: `${day}: ${pct}% up${agg.avg_latency ? ` (${agg.avg_latency}ms)` : ''}`,
      };
    });

    const uptimePct =
      totalChecks > 0 ? ((totalUp / totalChecks) * 100).toFixed(2) : null;
    const avgLatency =
      latencyCount > 0 ? Math.round(latencySum / latencyCount) : m.last_latency_ms;

    return { ...m, uptimePct, avgLatency, bars };
  });

  const anyDown = enriched.some((m) => m.last_status === 'down');
  const allUnknown = enriched.length === 0 || enriched.every((m) => m.last_status === 'unknown');
  const overall = anyDown ? 'degraded' : allUnknown ? 'pending' : 'operational';

  return { overall, monitors: enriched };
}

app.get('/', async (c) => {
  const theme = resolveTheme(c.env.THEME);
  const data = await loadStatusData(c.env.DB);

  const bannerText =
    data.overall === 'operational'
      ? 'All Systems Operational'
      : data.overall === 'degraded'
        ? 'Partial System Outage'
        : 'Awaiting Initial Health Check';

  const bannerColor =
    data.overall === 'operational'
      ? 'var(--success)'
      : data.overall === 'degraded'
        ? 'var(--danger)'
        : 'var(--text-muted)';

  return c.html(
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>System Status</title>
        <link rel="icon" href={FAVICON_DATA_URI} />
        <style dangerouslySetInnerHTML={{ __html: getSharedCss(theme) }} />
        <style
          dangerouslySetInnerHTML={{
            __html: `
          .status-banner {
            display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px;
            padding: 18px 22px; border-radius: var(--radius-lg); border: 1px solid var(--border);
            background: var(--surface); box-shadow: var(--shadow); margin-bottom: 24px;
          }
          .status-banner-title { display: flex; align-items: center; gap: 12px; font-size: 1.0625rem; font-weight: 700; margin: 0; }
          .dot { width: 9px; height: 9px; border-radius: 9999px; display: inline-block; flex-shrink: 0; }
          .monitor-list { display: grid; gap: 14px; }
          .monitor-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 14px; }
          .monitor-name { font-size: 1rem; font-weight: 600; margin: 0; }
          .monitor-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; font-size: 0.8125rem; }
          .bars { display: grid; grid-template-columns: repeat(90, minmax(0, 1fr)); gap: 2.5px; height: 26px; align-items: stretch; }
          .bar { border-radius: 9999px; background: var(--border); transition: transform 120ms ease; }
          .bar:hover { transform: scaleY(1.12); }
          .bar-up { background: var(--success); }
          .bar-down { background: var(--danger); }
          .bar-degraded { background: var(--warning); }
          .bars-foot { display: flex; justify-content: space-between; margin-top: 8px; font-size: 0.75rem; color: var(--text-muted); }
        `,
          }}
        />
      </head>
      <body>
        <main class="container">
          <header class="topbar">
            <div style="display:flex;align-items:center;gap:10px;">
              <Icon name="activity" size={20} />
              <h1 style="margin:0;font-size:1.25rem;">System Status</h1>
            </div>
            <div class="topbar-actions">
              <a href="/api/status.json" class="btn btn-sm mono">status.json</a>
            </div>
          </header>

          <section class="status-banner" aria-live="polite">
            <h2 class="status-banner-title">
              <span class="dot" style={`background:${bannerColor};`} aria-hidden="true" />
              <span>{bannerText}</span>
            </h2>
            <span class="muted tnum" style="font-size:0.8125rem;">
              {data.monitors.length} monitor{data.monitors.length === 1 ? '' : 's'} tracked
            </span>
          </section>

          <section class="monitor-list" aria-label="Monitors">
            {data.monitors.length === 0 ? (
              <div class="card muted">
                No monitors configured yet.
              </div>
            ) : (
              data.monitors.map((m) => {
                const statusLabel =
                  m.last_status === 'up'
                    ? 'Operational'
                    : m.last_status === 'down'
                      ? 'Down'
                      : 'Pending';
                const statusColor =
                  m.last_status === 'up'
                    ? 'var(--success)'
                    : m.last_status === 'down'
                      ? 'var(--danger)'
                      : 'var(--text-muted)';
                return (
                  <article key={m.id} class="card">
                    <div class="monitor-head">
                      <div>
                        <h3 class="monitor-name">{m.name}</h3>
                        <div class="muted mono" style="font-size:0.75rem;">{m.url}</div>
                      </div>
                      <div class="monitor-meta">
                        {m.avgLatency !== null ? (
                          <span class="muted tnum mono">{m.avgLatency}ms</span>
                        ) : null}
                        {m.uptimePct !== null ? (
                          <span class="tnum" style="font-weight:600;">{m.uptimePct}% uptime</span>
                        ) : null}
                        <span class="badge">
                          <span class="dot" style={`width:7px;height:7px;background:${statusColor};`} aria-hidden="true" />
                          {statusLabel}
                        </span>
                      </div>
                    </div>

                    <div class="bars" role="img" aria-label={`90-day uptime history for ${m.name}`}>
                      {m.bars.map((b) => (
                        <span
                          key={b.day}
                          class={`bar ${b.state !== 'empty' ? `bar-${b.state}` : ''}`}
                          title={b.label}
                        />
                      ))}
                    </div>
                    <div class="bars-foot">
                      <span>90 days ago</span>
                      <span>Today</span>
                    </div>
                  </article>
                );
              })
            )}
          </section>
        </main>
      </body>
    </html>,
  );
});

app.get('/api/status.json', async (c) => {
  const data = await loadStatusData(c.env.DB);
  return c.json({
    overall: data.overall,
    generatedAt: new Date().toISOString(),
    monitors: data.monitors.map((m) => ({
      id: m.id,
      name: m.name,
      url: m.url,
      status: m.last_status,
      latencyMs: m.last_latency_ms,
      uptimePct: m.uptimePct,
      lastCheckedAt: m.last_checked_at,
    })),
  });
});

export default {
  fetch: app.fetch,
  async scheduled(
    _controller: ScheduledController,
    env: UptimeBindings,
    ctx: ExecutionContext,
  ): Promise<void> {
    ctx.waitUntil(runMonitorChecks(env));
  },
};
