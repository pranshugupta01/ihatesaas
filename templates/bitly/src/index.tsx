import { Hono } from 'hono';
import {
  adminBasePath,
  mountAdminArea,
  type AdminAuthBindings,
} from '../../_shared/auth.js';
import { Icon } from '../../_shared/icons.js';
import { FAVICON_DATA_URI, getSharedCss, resolveTheme } from '../../_shared/themes.js';
import { normalizeSafeHttpUrl } from '../../_shared/url.js';
import { renderQrSvg } from './qr.js';

export interface BitlyBindings extends AdminAuthBindings {
  DB: D1Database;
  THEME?: string;
}

interface ShortLinkRow {
  slug: string;
  long_url: string;
  title: string | null;
  clicks: number;
  created_at: string;
}

interface TopStatRow {
  label: string;
  count: number;
}

const SLUG_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const RESERVED_SLUGS = new Set(['admin', 'api', 'favicon.ico', 'robots.txt']);

const app = new Hono<{ Bindings: BitlyBindings }>();

mountAdminArea(
  app,
  {
    appTitle: 'Short Links',
    getTheme: (c) => c.env.THEME ?? 'midnight-dark',
  },
  (adminApp) => {
    adminApp.get('/', async (c) => {
      const base = adminBasePath(c.env);
      const theme = resolveTheme(c.env.THEME);
      const [{ results: links }, { results: topCountries }, { results: topReferrers }] =
        await Promise.all([
          c.env.DB.prepare(
            'SELECT slug, long_url, title, clicks, created_at FROM short_links ORDER BY clicks DESC, created_at DESC',
          ).all<ShortLinkRow>(),
          c.env.DB.prepare(
            "SELECT COALESCE(NULLIF(country, ''), 'Unknown') AS label, COUNT(*) AS count FROM click_logs GROUP BY label ORDER BY count DESC LIMIT 5",
          ).all<TopStatRow>(),
          c.env.DB.prepare(
            "SELECT COALESCE(NULLIF(referrer, ''), 'Direct') AS label, COUNT(*) AS count FROM click_logs GROUP BY label ORDER BY count DESC LIMIT 5",
          ).all<TopStatRow>(),
        ]);

      const totalClicks = links.reduce((sum, l) => sum + (l.clicks ?? 0), 0);
      const origin = new URL(c.req.url).origin;
      const errorMsg = c.req.query('error');

      return c.html(
        <html lang="en">
          <head>
            <meta charset="utf-8" />
            <meta name="viewport" content="width=device-width, initial-scale=1" />
            <title>Short Links — Admin</title>
            <link rel="icon" href={FAVICON_DATA_URI} />
            <style dangerouslySetInnerHTML={{ __html: getSharedCss(theme) }} />
            <style
              dangerouslySetInnerHTML={{
                __html: `
              .grid-3 { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; margin-bottom: 20px; }
              .create-grid { display: grid; gap: 12px; grid-template-columns: 2fr 1fr 1.2fr auto; align-items: end; }
              @media (max-width: 720px) { .create-grid { grid-template-columns: 1fr; } }
              .analytics-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 20px; }
              @media (max-width: 640px) { .analytics-grid { grid-template-columns: 1fr; } }
              .dest-url { max-width: 300px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: block; }
              .stat-row { display: flex; justify-content: space-between; padding: 8px 0; border-bottom: 1px solid var(--border); font-size: 0.875rem; }
              .stat-row:last-child { border-bottom: none; }
            `,
              }}
            />
          </head>
          <body>
            <main class="container" style="max-width:960px;">
              <header class="topbar">
                <div>
                  <h1 style="margin:0;font-size:1.25rem;">Short Links Admin</h1>
                  <div class="muted mono" style="font-size:0.8125rem;">{origin}</div>
                </div>
                <div class="topbar-actions">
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

              <section class="grid-3" aria-label="Summary">
                <div class="card">
                  <div class="muted" style="font-size:0.75rem;font-weight:600;text-transform:uppercase;">Short Links</div>
                  <div class="tnum" style="font-size:1.5rem;font-weight:700;margin-top:4px;">{links.length}</div>
                </div>
                <div class="card">
                  <div class="muted" style="font-size:0.75rem;font-weight:600;text-transform:uppercase;">Total Clicks</div>
                  <div class="tnum" style="font-size:1.5rem;font-weight:700;margin-top:4px;">{totalClicks}</div>
                </div>
              </section>

              <section class="card" style="margin-bottom:20px;" aria-labelledby="create-heading">
                <h2 id="create-heading" style="margin:0 0 14px;font-size:1rem;">Create Short Link</h2>
                <form method="post" action={`${base}/api/links`} class="create-grid">
                  <div>
                    <label class="label" for="long-url">Destination URL</label>
                    <input id="long-url" name="long_url" type="url" class="input mono" placeholder="https://example.com/long-article" required />
                  </div>
                  <div>
                    <label class="label" for="slug">Custom Slug</label>
                    <input id="slug" name="slug" type="text" class="input mono" placeholder="launch-post" pattern="[A-Za-z0-9_-]+" />
                  </div>
                  <div>
                    <label class="label" for="title">Label (optional)</label>
                    <input id="title" name="title" type="text" class="input" placeholder="Launch Post" />
                  </div>
                  <button type="submit" class="btn btn-primary">
                    <Icon name="plus" size={16} /> Shorten
                  </button>
                </form>
              </section>

              <section class="card" aria-labelledby="links-heading">
                <h2 id="links-heading" style="margin:0 0 12px;font-size:1rem;">All Short Links</h2>
                <div class="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Slug</th>
                        <th>Destination</th>
                        <th style="text-align:right;">Clicks</th>
                        <th style="text-align:right;">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {links.length === 0 ? (
                        <tr>
                          <td colspan={4} class="muted">No short links created yet.</td>
                        </tr>
                      ) : (
                        links.map((link) => {
                          const shortUrl = `${origin}/${link.slug}`;
                          return (
                            <tr key={link.slug}>
                              <td>
                                <a href={`/${link.slug}`} class="mono" style="font-weight:600;text-decoration:none;" target="_blank" rel="noopener noreferrer">
                                  /{link.slug}
                                </a>
                                {link.title ? (
                                  <div class="muted" style="font-size:0.75rem;">{link.title}</div>
                                ) : null}
                              </td>
                              <td>
                                <span class="dest-url mono muted" title={link.long_url}>
                                  {link.long_url}
                                </span>
                              </td>
                              <td class="tnum" style="text-align:right;font-weight:600;">
                                {link.clicks}
                              </td>
                              <td>
                                <div style="display:flex;justify-content:flex-end;gap:6px;">
                                  <button
                                    type="button"
                                    class="btn btn-sm copy-btn"
                                    data-copy={shortUrl}
                                    aria-label={`Copy ${shortUrl}`}
                                  >
                                    <Icon name="copy" size={14} /> <span class="copy-label">Copy</span>
                                  </button>
                                  <button
                                    type="button"
                                    class="btn btn-sm qr-btn"
                                    data-slug={link.slug}
                                    data-short={shortUrl}
                                    aria-label={`QR code for ${link.slug}`}
                                  >
                                    <Icon name="qr" size={14} /> QR
                                  </button>
                                  <form method="post" action={`${base}/api/links/${encodeURIComponent(link.slug)}/delete`}>
                                    <button type="submit" class="btn btn-sm btn-danger" aria-label={`Delete ${link.slug}`}>
                                      <Icon name="trash" size={14} />
                                    </button>
                                  </form>
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </section>

              <section class="analytics-grid" aria-label="Analytics">
                <div class="card">
                  <h3 style="margin:0 0 10px;font-size:0.9375rem;">Top Countries</h3>
                  {topCountries.length === 0 ? (
                    <p class="muted" style="margin:0;font-size:0.875rem;">No click logs yet.</p>
                  ) : (
                    topCountries.map((row) => (
                      <div key={row.label} class="stat-row">
                        <span class="mono">{row.label}</span>
                        <span class="tnum muted">{row.count}</span>
                      </div>
                    ))
                  )}
                </div>
                <div class="card">
                  <h3 style="margin:0 0 10px;font-size:0.9375rem;">Top Referrers</h3>
                  {topReferrers.length === 0 ? (
                    <p class="muted" style="margin:0;font-size:0.875rem;">No click logs yet.</p>
                  ) : (
                    topReferrers.map((row) => (
                      <div key={row.label} class="stat-row">
                        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:260px;">{row.label}</span>
                        <span class="tnum muted">{row.count}</span>
                      </div>
                    ))
                  )}
                </div>
              </section>

              <dialog id="qr-dialog" style="border:1px solid var(--border);border-radius:18px;background:var(--surface);color:var(--text);padding:24px;max-width:340px;width:90%;box-shadow:var(--shadow);">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
                  <strong id="qr-title" class="mono" style="font-size:0.9375rem;">QR Code</strong>
                  <button type="button" class="btn btn-sm" id="qr-close">Close</button>
                </div>
                <div style="background:#FFFFFF;padding:12px;border-radius:12px;display:grid;place-items:center;margin-bottom:14px;">
                  <img id="qr-img" src="" alt="QR code" width="216" height="216" style="display:block;" />
                </div>
                <div style="display:flex;gap:8px;justify-content:space-between;align-items:center;">
                  <span id="qr-url" class="muted mono" style="font-size:0.75rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" />
                  <a id="qr-dl" class="btn btn-sm btn-primary" href="#" download="qr.svg">
                    <Icon name="download" size={14} /> SVG
                  </a>
                </div>
              </dialog>
            </main>
            <script
              dangerouslySetInnerHTML={{
                __html: `
              document.querySelectorAll('.copy-btn').forEach((btn) => {
                btn.addEventListener('click', async () => {
                  const val = btn.getAttribute('data-copy');
                  if (!val || !navigator.clipboard) return;
                  await navigator.clipboard.writeText(val);
                  const label = btn.querySelector('.copy-label');
                  if (label) {
                    label.textContent = 'Copied';
                    setTimeout(() => { label.textContent = 'Copy'; }, 1400);
                  }
                });
              });
              const dialog = document.getElementById('qr-dialog');
              const qrImg = document.getElementById('qr-img');
              const qrUrl = document.getElementById('qr-url');
              const qrDl = document.getElementById('qr-dl');
              const qrTitle = document.getElementById('qr-title');
              document.querySelectorAll('.qr-btn').forEach((btn) => {
                btn.addEventListener('click', () => {
                  const slug = btn.getAttribute('data-slug');
                  const shortUrl = btn.getAttribute('data-short');
                  const svgUrl = '/' + encodeURIComponent(slug) + '/qr.svg';
                  qrTitle.textContent = '/' + slug;
                  qrUrl.textContent = shortUrl;
                  qrImg.src = svgUrl;
                  qrDl.href = svgUrl;
                  qrDl.setAttribute('download', slug + '-qr.svg');
                  dialog.showModal();
                });
              });
              document.getElementById('qr-close').addEventListener('click', () => dialog.close());
              dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
            `,
              }}
            />
          </body>
        </html>,
      );
    });

    adminApp.post('/api/links', async (c) => {
      const base = adminBasePath(c.env);
      const isJson = (c.req.header('Content-Type') ?? '').includes('application/json');
      const body = isJson
        ? ((await c.req.json()) as Record<string, unknown>)
        : await c.req.parseBody();

      const rawLong = typeof body.long_url === 'string' ? body.long_url : '';
      const safeLong = normalizeSafeHttpUrl(rawLong);
      if (!safeLong) {
        return isJson
          ? c.json({ error: 'Please enter a valid web URL starting with http:// or https://.' }, 400)
          : c.redirect(`${base}?error=Please+enter+a+valid+URL+starting+with+http%3A%2F%2F+or+https%3A%2F%2F`, 302);
      }

      const configuredAdminSlug = base.replace(/^\/+|\/+$/g, '').toLowerCase();
      let slug = typeof body.slug === 'string' ? body.slug.trim() : '';
      if (!slug) {
        slug = crypto.randomUUID().slice(0, 7);
      }
      if (
        !SLUG_RE.test(slug) ||
        RESERVED_SLUGS.has(slug.toLowerCase()) ||
        slug.toLowerCase() === configuredAdminSlug
      ) {
        return isJson
          ? c.json({ error: 'That short name is invalid or reserved. Please pick another.' }, 400)
          : c.redirect(`${base}?error=That+short+name+is+invalid+or+reserved`, 302);
      }

      const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim() : null;
      await c.env.DB.prepare(
        'INSERT OR REPLACE INTO short_links (slug, long_url, title, clicks) VALUES (?, ?, ?, COALESCE((SELECT clicks FROM short_links WHERE slug = ?), 0))',
      )
        .bind(slug, safeLong, title, slug)
        .run();

      if (isJson) {
        return c.json({ ok: true, slug, long_url: safeLong }, 201);
      }
      return c.redirect(base, 302);
    });

    adminApp.post('/api/links/:slug/delete', async (c) => {
      const base = adminBasePath(c.env);
      const slug = c.req.param('slug');
      await c.env.DB.prepare('DELETE FROM short_links WHERE slug = ?').bind(slug).run();
      if ((c.req.header('Accept') ?? '').includes('application/json')) {
        return c.json({ ok: true });
      }
      return c.redirect(base, 302);
    });

    adminApp.delete('/api/links/:slug', async (c) => {
      const slug = c.req.param('slug');
      await c.env.DB.prepare('DELETE FROM short_links WHERE slug = ?').bind(slug).run();
      return c.json({ ok: true });
    });
  },
);

app.get('/', (c) => {
  const theme = resolveTheme(c.env.THEME);
  return c.html(
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Short Links</title>
        <link rel="icon" href={FAVICON_DATA_URI} />
        <style dangerouslySetInnerHTML={{ __html: getSharedCss(theme) }} />
        <style
          dangerouslySetInnerHTML={{
            __html: `
          .center-wrap { min-height: 100vh; display: grid; place-items: center; padding: 20px; }
          .hub-card { width: 100%; max-width: 440px; text-align: center; }
          .hub-icon {
            width: 44px; height: 44px; border-radius: 10px; border: 1px solid var(--border);
            display: grid; place-items: center; margin: 0 auto 14px; color: var(--accent);
          }
        `,
          }}
        />
      </head>
      <body>
        <main class="center-wrap">
          <section class="card hub-card">
            <div class="hub-icon">
              <Icon name="link" size={20} />
            </div>
            <h1 style="margin:0 0 6px;font-size:1.25rem;">Personal Link Shortener</h1>
            <p class="muted" style="margin:0;font-size:0.9rem;">
              Fast edge redirects and crisp QR codes hosted on Cloudflare Workers.
            </p>
          </section>
        </main>
      </body>
    </html>,
  );
});

app.get('/:slug/qr.svg', async (c) => {
  const slug = c.req.param('slug');
  const row = await c.env.DB.prepare(
    'SELECT slug FROM short_links WHERE slug = ?',
  )
    .bind(slug)
    .first<{ slug: string }>();

  if (!row) {
    return c.notFound();
  }

  const origin = new URL(c.req.url).origin;
  const svg = renderQrSvg(`${origin}/${row.slug}`);
  return new Response(svg, {
    status: 200,
    headers: {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});

app.get('/:slug', async (c) => {
  const slug = c.req.param('slug');
  if (RESERVED_SLUGS.has(slug.toLowerCase())) {
    return c.notFound();
  }

  const row = await c.env.DB.prepare(
    'SELECT slug, long_url FROM short_links WHERE slug = ?',
  )
    .bind(slug)
    .first<{ slug: string; long_url: string }>();

  if (!row) {
    return c.notFound();
  }

  const safeUrl = normalizeSafeHttpUrl(row.long_url);
  if (!safeUrl) {
    return c.json({ error: 'Invalid destination URL' }, 400);
  }

  const referrer = c.req.header('Referer')?.slice(0, 500) ?? null;
  const userAgent = c.req.header('User-Agent')?.slice(0, 250) ?? null;
  const cfCountry = (c.req.raw as unknown as { cf?: { country?: string } }).cf?.country ?? null;

  const logPromise = c.env.DB.batch([
    c.env.DB.prepare('UPDATE short_links SET clicks = clicks + 1 WHERE slug = ?').bind(row.slug),
    c.env.DB.prepare(
      'INSERT INTO click_logs (slug, country, referrer, user_agent) VALUES (?, ?, ?, ?)',
    ).bind(row.slug, cfCountry, referrer, userAgent),
  ]);

  let hasCtx = false;
  try {
    c.executionCtx.waitUntil(logPromise);
    hasCtx = true;
  } catch {
    hasCtx = false;
  }
  if (!hasCtx) {
    await logPromise;
  }

  return c.redirect(safeUrl, 302);
});

export default app;
