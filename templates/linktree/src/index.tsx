import { Hono } from 'hono';
import {
  adminBasePath,
  mountAdminArea,
  type AdminAuthBindings,
} from '../../_shared/auth.js';
import { Icon } from '../../_shared/icons.js';
import { FAVICON_DATA_URI, getSharedCss, resolveTheme } from '../../_shared/themes.js';
import { normalizeSafeHttpUrl } from '../../_shared/url.js';

export interface LinktreeBindings extends AdminAuthBindings {
  DB: D1Database;
  ASSETS?: Fetcher;
  THEME?: string;
}

interface ProfileRow {
  id: number;
  handle: string | null;
  title: string | null;
  bio: string | null;
  avatar_path: string | null;
  theme: string | null;
}

interface LinkRow {
  id: number;
  title: string;
  url: string;
  icon: string | null;
  position: number;
  is_active: number;
  clicks: number;
}

const app = new Hono<{ Bindings: LinktreeBindings }>();

async function getProfile(db: D1Database): Promise<ProfileRow> {
  const row = await db
    .prepare('SELECT id, handle, title, bio, avatar_path, theme FROM profile WHERE id = 1')
    .first<ProfileRow>();
  return (
    row ?? {
      id: 1,
      handle: 'owner',
      title: 'My Links',
      bio: '',
      avatar_path: null,
      theme: 'midnight-dark',
    }
  );
}

// Stealth admin area mounted before public routes
mountAdminArea(
  app,
  {
    appTitle: 'Links',
    getTheme: async (c) => {
      const p = await getProfile(c.env.DB).catch(() => null);
      return p?.theme ?? c.env.THEME ?? 'midnight-dark';
    },
  },
  (adminApp) => {
    adminApp.get('/', async (c) => {
      const base = adminBasePath(c.env);
      const profile = await getProfile(c.env.DB);
      const theme = resolveTheme(profile.theme ?? c.env.THEME);
      const { results: links } = await c.env.DB.prepare(
        'SELECT id, title, url, icon, position, is_active, clicks FROM links ORDER BY position ASC, id ASC',
      ).all<LinkRow>();

      const totalClicks = links.reduce((sum, l) => sum + (l.clicks ?? 0), 0);
      const activeCount = links.filter((l) => l.is_active === 1).length;
      const errorMsg = c.req.query('error');

      return c.html(
        <html lang="en">
          <head>
            <meta charset="utf-8" />
            <meta name="viewport" content="width=device-width, initial-scale=1" />
            <title>{profile.title ?? 'Links'} — Admin</title>
            <link rel="icon" href={FAVICON_DATA_URI} />
            <style dangerouslySetInnerHTML={{ __html: getSharedCss(theme) }} />
            <style
              dangerouslySetInnerHTML={{
                __html: `
              .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-bottom: 24px; }
              .kpi-label { font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-muted); font-weight: 600; }
              .kpi-val { font-size: 1.5rem; font-weight: 700; margin-top: 4px; }
              .form-grid { display: grid; gap: 12px; grid-template-columns: 1fr 1fr auto; align-items: end; }
              .profile-grid { display: grid; gap: 12px; grid-template-columns: 1fr 1fr 160px; }
              @media (max-width: 640px) { .form-grid, .profile-grid { grid-template-columns: 1fr; } }
              .admin-stack { display: grid; gap: 10px; margin-top: 20px; }
              .admin-link-row {
                display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px;
                padding: 14px 16px; border-radius: var(--radius); border: 1px solid var(--border); background: var(--surface);
              }
              .admin-link-meta { min-width: 0; flex: 1; }
              .admin-link-title { font-weight: 600; display: flex; align-items: center; gap: 8px; }
              .admin-link-url { font-size: 0.8125rem; color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 440px; }
              .admin-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
            `,
              }}
            />
          </head>
          <body>
            <main class="container">
              <header class="topbar">
                <div>
                  <h1 style="margin:0;font-size:1.25rem;">Linktree Admin</h1>
                  <div class="muted mono" style="font-size:0.8125rem;">@{profile.handle ?? 'owner'}</div>
                </div>
                <div class="topbar-actions">
                  <a href="/" class="btn btn-sm">
                    <Icon name="arrow-up-right" size={14} /> View Public Page
                  </a>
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

              <section class="kpi-grid" aria-label="Statistics">
                <div class="card">
                  <div class="kpi-label">Active Links</div>
                  <div class="kpi-val tnum">{activeCount}</div>
                </div>
                <div class="card">
                  <div class="kpi-label">Total Links</div>
                  <div class="kpi-val tnum">{links.length}</div>
                </div>
                <div class="card">
                  <div class="kpi-label">Total Clicks</div>
                  <div class="kpi-val tnum">{totalClicks}</div>
                </div>
              </section>

              <section class="card" style="margin-bottom:20px;" aria-labelledby="profile-heading">
                <h2 id="profile-heading" style="margin:0 0 14px;font-size:1rem;">Profile &amp; Theme</h2>
                <form method="post" action={`${base}/api/profile`} style="display:grid;gap:12px;">
                  <div class="profile-grid">
                    <div>
                      <label class="label" for="prof-title">Display Name</label>
                      <input id="prof-title" name="title" type="text" class="input" value={profile.title ?? ''} placeholder="Your Name" />
                    </div>
                    <div>
                      <label class="label" for="prof-handle">Handle</label>
                      <input id="prof-handle" name="handle" type="text" class="input mono" value={profile.handle ?? ''} placeholder="yourhandle" />
                    </div>
                    <div>
                      <label class="label" for="theme-select">Theme</label>
                      <select id="theme-select" name="theme" class="select">
                        <option value="midnight-dark" selected={theme === 'midnight-dark'}>Midnight Dark</option>
                        <option value="minimal-light" selected={theme === 'minimal-light'}>Minimal Light</option>
                        <option value="paper" selected={theme === 'paper'}>Paper</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label class="label" for="prof-bio">Bio</label>
                    <textarea id="prof-bio" name="bio" class="textarea" style="min-height:68px;" placeholder="Short bio...">{profile.bio ?? ''}</textarea>
                  </div>
                  <div>
                    <button type="submit" class="btn btn-primary">Save Profile</button>
                  </div>
                </form>
              </section>

              <section class="card" aria-labelledby="add-link-heading">
                <h2 id="add-link-heading" style="margin:0 0 14px;font-size:1rem;">Add New Link</h2>
                <form method="post" action={`${base}/api/links`} class="form-grid">
                  <div>
                    <label class="label" for="link-title">Title</label>
                    <input id="link-title" name="title" type="text" class="input" placeholder="My Newsletter" required />
                  </div>
                  <div>
                    <label class="label" for="link-url">Destination URL</label>
                    <input id="link-url" name="url" type="url" class="input mono" placeholder="https://example.com" required />
                  </div>
                  <button type="submit" class="btn btn-primary">
                    <Icon name="plus" size={16} /> Add Link
                  </button>
                </form>
              </section>

              <section aria-labelledby="links-list-heading" class="admin-stack">
                <h2 id="links-list-heading" style="margin:8px 0 0;font-size:1rem;">Links</h2>
                {links.map((link, idx) => (
                  <div key={link.id} class="admin-link-row">
                    <div class="admin-link-meta">
                      <div class="admin-link-title">
                        <Icon name={link.icon} size={16} />
                        <span>{link.title}</span>
                        {link.is_active === 0 ? (
                          <span class="badge muted">Paused</span>
                        ) : null}
                      </div>
                      <div class="admin-link-url mono">{link.url}</div>
                    </div>
                    <div class="admin-actions">
                      <span class="badge tnum">{link.clicks} clicks</span>
                      {idx > 0 ? (
                        <form method="post" action={`${base}/api/links/${link.id}/move`}>
                          <input type="hidden" name="dir" value="up" />
                          <button type="submit" class="btn btn-sm" aria-label={`Move ${link.title} up`}>Up</button>
                        </form>
                      ) : null}
                      {idx < links.length - 1 ? (
                        <form method="post" action={`${base}/api/links/${link.id}/move`}>
                          <input type="hidden" name="dir" value="down" />
                          <button type="submit" class="btn btn-sm" aria-label={`Move ${link.title} down`}>Down</button>
                        </form>
                      ) : null}
                      <form method="post" action={`${base}/api/links/${link.id}/toggle`}>
                        <button type="submit" class="btn btn-sm">
                          {link.is_active === 1 ? 'Pause' : 'Enable'}
                        </button>
                      </form>
                      <form method="post" action={`${base}/api/links/${link.id}/delete`}>
                        <button type="submit" class="btn btn-sm btn-danger" aria-label={`Delete ${link.title}`}>
                          <Icon name="trash" size={14} />
                        </button>
                      </form>
                    </div>
                  </div>
                ))}
              </section>
            </main>
          </body>
        </html>,
      );
    });

    adminApp.post('/api/profile', async (c) => {
      const base = adminBasePath(c.env);
      const body = await parsePayload(c);
      const current = await getProfile(c.env.DB);
      const theme = resolveTheme(
        typeof body.theme === 'string' ? body.theme : current.theme,
      );
      const title =
        typeof body.title === 'string' ? body.title.trim().slice(0, 120) : current.title;
      const handle =
        typeof body.handle === 'string'
          ? body.handle.trim().replace(/^@+/, '').slice(0, 64)
          : current.handle;
      const bio =
        typeof body.bio === 'string' ? body.bio.trim().slice(0, 500) : current.bio;

      await c.env.DB.prepare(
        'UPDATE profile SET title = ?, handle = ?, bio = ?, theme = ? WHERE id = 1',
      )
        .bind(title || null, handle || null, bio || null, theme)
        .run();

      if ((c.req.header('Content-Type') ?? '').includes('application/json')) {
        return c.json({ ok: true, theme, title, handle, bio });
      }
      return c.redirect(base, 302);
    });

    adminApp.post('/api/links', async (c) => {
      const base = adminBasePath(c.env);
      const isJson = (c.req.header('Content-Type') ?? '').includes('application/json');
      const body = await parsePayload(c);
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
      const safeUrl = normalizeSafeHttpUrl(rawUrl);

      if (!title || !safeUrl) {
        if (isJson) {
          return c.json(
            { error: 'Please enter a title and a valid web URL starting with http:// or https://.' },
            400,
          );
        }
        return c.redirect(`${base}?error=Please+enter+a+title+and+a+valid+URL`, 302);
      }

      const maxPos = await c.env.DB.prepare('SELECT COALESCE(MAX(position), -1) AS m FROM links')
        .first<{ m: number }>();
      const nextPos = (maxPos?.m ?? -1) + 1;

      const icon = typeof body.icon === 'string' && body.icon.trim() ? body.icon.trim() : 'link';
      const result = await c.env.DB.prepare(
        'INSERT INTO links (title, url, icon, position, is_active, clicks) VALUES (?, ?, ?, ?, 1, 0)',
      )
        .bind(title, safeUrl, icon, nextPos)
        .run();

      if (isJson) {
        return c.json({ ok: true, id: result.meta.last_row_id }, 201);
      }
      return c.redirect(base, 302);
    });

    adminApp.post('/api/links/:id/toggle', async (c) => {
      const base = adminBasePath(c.env);
      const id = Number(c.req.param('id'));
      if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Invalid ID' }, 400);
      await c.env.DB.prepare(
        'UPDATE links SET is_active = CASE WHEN is_active = 1 THEN 0 ELSE 1 END WHERE id = ?',
      )
        .bind(id)
        .run();
      if ((c.req.header('Accept') ?? '').includes('application/json')) {
        return c.json({ ok: true });
      }
      return c.redirect(base, 302);
    });

    adminApp.post('/api/links/:id/move', async (c) => {
      const base = adminBasePath(c.env);
      const id = Number(c.req.param('id'));
      if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Invalid ID' }, 400);
      const body = await parsePayload(c);
      const dir = body.dir === 'up' ? -1 : 1;

      const { results: links } = await c.env.DB.prepare(
        'SELECT id, position FROM links ORDER BY position ASC, id ASC',
      ).all<{ id: number; position: number }>();

      const idx = links.findIndex((l) => l.id === id);
      const swapIdx = idx + dir;
      if (idx >= 0 && swapIdx >= 0 && swapIdx < links.length) {
        const a = links[idx]!;
        const b = links[swapIdx]!;
        await c.env.DB.batch([
          c.env.DB.prepare('UPDATE links SET position = ? WHERE id = ?').bind(swapIdx, a.id),
          c.env.DB.prepare('UPDATE links SET position = ? WHERE id = ?').bind(idx, b.id),
        ]);
      }
      return c.redirect(base, 302);
    });

    adminApp.post('/api/links/:id/delete', async (c) => {
      const base = adminBasePath(c.env);
      const id = Number(c.req.param('id'));
      if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Invalid ID' }, 400);
      await c.env.DB.prepare('DELETE FROM links WHERE id = ?').bind(id).run();
      if ((c.req.header('Accept') ?? '').includes('application/json')) {
        return c.json({ ok: true });
      }
      return c.redirect(base, 302);
    });
  },
);

app.get('/avatar.:ext', async (c) => {
  if (c.env.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  return c.notFound();
});

app.get('/', async (c) => {
  const profile = await getProfile(c.env.DB);
  const theme = resolveTheme(profile.theme ?? c.env.THEME);
  const { results: links } = await c.env.DB.prepare(
    'SELECT id, title, url, icon, position, is_active, clicks FROM links WHERE is_active = 1 ORDER BY position ASC, id ASC',
  ).all<LinkRow>();

  const displayName = profile.title?.trim() || `@${profile.handle ?? 'links'}`;
  const initials = displayName.replace(/^@/, '').slice(0, 2).toUpperCase();
  const safeAvatar =
    profile.avatar_path &&
    profile.avatar_path.startsWith('/') &&
    !profile.avatar_path.startsWith('//')
      ? profile.avatar_path
      : null;

  return c.html(
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{displayName}</title>
        <link rel="icon" href={FAVICON_DATA_URI} />
        <style dangerouslySetInnerHTML={{ __html: getSharedCss(theme) }} />
        <style
          dangerouslySetInnerHTML={{
            __html: `
          .bio-shell { max-width: 520px; margin: 0 auto; padding: 56px 18px 72px; }
          .profile-head { text-align: center; margin-bottom: 36px; }
          .avatar-frame {
            width: 92px; height: 92px; border-radius: 9999px; margin: 0 auto 18px;
            border: 1px solid var(--border-strong); background: var(--surface);
            box-shadow: var(--shadow);
            display: grid; place-items: center; overflow: hidden;
            font-weight: 600; font-size: 1.375rem; letter-spacing: -0.02em;
          }
          .avatar-frame img { width: 100%; height: 100%; object-fit: cover; display: block; }
          .profile-title { margin: 0 0 6px; font-size: 1.5rem; font-weight: 700; letter-spacing: -0.025em; }
          .profile-handle {
            display: inline-block; margin-bottom: 14px; padding: 2px 10px; border-radius: 9999px;
            border: 1px solid var(--border); background: var(--surface);
            font-size: 0.75rem; color: var(--text-muted);
          }
          .profile-bio { margin: 0 auto; max-width: 42ch; color: var(--text-muted); font-size: 0.9375rem; line-height: 1.55; white-space: pre-line; }
          .link-stack { display: grid; gap: 12px; }
          .link-card {
            display: flex; align-items: center; justify-content: space-between; gap: 14px;
            min-height: 60px; padding: 12px 18px; border-radius: 16px;
            border: 1px solid var(--border); background: var(--surface);
            text-decoration: none; box-shadow: var(--shadow);
            transition: background-color 180ms cubic-bezier(0.2, 0.8, 0.2, 1), border-color 180ms ease, transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1), box-shadow 180ms ease;
          }
          .link-card:hover {
            background: var(--surface-hover); border-color: var(--border-strong);
            transform: translateY(-1px); box-shadow: var(--shadow-hover);
          }
          .link-card:active { transform: translateY(0) scale(0.99); }
          .link-card-left { display: flex; align-items: center; gap: 14px; min-width: 0; }
          .link-icon-chip {
            width: 36px; height: 36px; border-radius: 10px;
            border: 1px solid var(--border); background: var(--surface-elevated);
            display: grid; place-items: center; color: var(--text-muted); flex-shrink: 0;
            transition: color 180ms ease, border-color 180ms ease;
          }
          .link-card:hover .link-icon-chip { color: var(--text); border-color: var(--border-strong); }
          .link-title { font-weight: 550; font-size: 0.9375rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
          .link-arrow { color: var(--text-muted); transition: transform 180ms ease, color 180ms ease; flex-shrink: 0; }
          .link-card:hover .link-arrow { color: var(--text); transform: translate(2px, -2px); }
          .page-footer { margin-top: 44px; text-align: center; font-size: 0.75rem; color: var(--text-muted); }
          .page-footer a { text-decoration: none; padding: 6px 12px; border-radius: 9999px; border: 1px solid transparent; transition: border-color 150ms ease, color 150ms ease; }
          .page-footer a:hover { color: var(--text); border-color: var(--border); }
        `,
          }}
        />
      </head>
      <body>
        <main class="bio-shell">
          <header class="profile-head">
            <div class="avatar-frame">
              {safeAvatar ? (
                <img src={safeAvatar} alt={displayName} width="88" height="88" />
              ) : (
                <span>{initials}</span>
              )}
            </div>
            <h1 class="profile-title">{displayName}</h1>
            {profile.handle ? (
              <div class="profile-handle mono">@{profile.handle}</div>
            ) : null}
            {profile.bio ? <p class="profile-bio">{profile.bio}</p> : null}
          </header>

          <nav aria-label="Links" class="link-stack">
            {links.length === 0 ? (
              <div class="card muted" style="text-align:center;">
                No active links yet.
              </div>
            ) : (
              links.map((link) => (
                <a
                  key={link.id}
                  href={`/go/${link.id}`}
                  class="link-card"
                  rel="noopener noreferrer"
                >
                  <span class="link-card-left">
                    <span class="link-icon-chip">
                      <Icon name={link.icon} size={17} />
                    </span>
                    <span class="link-title">{link.title}</span>
                  </span>
                  <span class="link-arrow">
                    <Icon name="arrow-up-right" size={16} />
                  </span>
                </a>
              ))
            )}
          </nav>
        </main>
      </body>
    </html>,
  );
});

app.get('/go/:id', async (c) => {
  const rawId = Number(c.req.param('id'));
  if (!Number.isInteger(rawId) || rawId <= 0) {
    return c.notFound();
  }

  const link = await c.env.DB.prepare(
    'SELECT id, url FROM links WHERE id = ? AND is_active = 1',
  )
    .bind(rawId)
    .first<{ id: number; url: string }>();

  if (!link) {
    return c.notFound();
  }

  const safeUrl = normalizeSafeHttpUrl(link.url);
  if (!safeUrl) {
    return c.json({ error: 'Invalid link URL' }, 400);
  }

  const referrer = c.req.header('Referer')?.slice(0, 500) ?? null;
  const cfCountry = (c.req.raw as unknown as { cf?: { country?: string } }).cf?.country ?? null;

  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE links SET clicks = clicks + 1 WHERE id = ?').bind(link.id),
    c.env.DB.prepare(
      'INSERT INTO click_events (link_id, referrer, country) VALUES (?, ?, ?)',
    ).bind(link.id, referrer, cfCountry),
  ]);

  return c.redirect(safeUrl, 302);
});

async function parsePayload(c: { req: { header: (k: string) => string | undefined; json: () => Promise<any>; parseBody: () => Promise<Record<string, any>> } }) {
  const ct = c.req.header('Content-Type') ?? '';
  if (ct.includes('application/json')) {
    return (await c.req.json()) as Record<string, unknown>;
  }
  return await c.req.parseBody();
}

export default app;
