import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { FAVICON_DATA_URI, getSharedCss, resolveTheme } from './themes.js';

export const ADMIN_COOKIE_NAME = 'ihatesaas_admin';
const RESERVED_ADMIN_SLUGS = new Set([
  'api',
  'go',
  'f',
  'avatar',
  'favicon.ico',
  'robots.txt',
]);

export interface AdminAuthBindings {
  ADMIN_TOKEN?: string;
  ADMIN_PATH?: string;
}

export function resolveAdminBasePath(env?: AdminAuthBindings): string {
  const raw = (env?.ADMIN_PATH ?? '').trim().replace(/^\/+|\/+$/g, '').toLowerCase();
  if (raw && /^[a-z0-9][a-z0-9_-]{1,47}$/.test(raw) && !RESERVED_ADMIN_SLUGS.has(raw)) {
    return raw;
  }
  return 'admin';
}

export function adminBasePath(env?: AdminAuthBindings): string {
  return `/${resolveAdminBasePath(env)}`;
}

/**
 * Constant-time UTF-8 string comparison safe for Cloudflare Workers runtime.
 * Always rejects empty expected tokens.
 */
export function timingSafeEqualStrings(a: string, b: string): boolean {
  if (!a || !b) return false;
  const encoder = new TextEncoder();
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  const maxLen = Math.max(aBytes.length, bBytes.length);

  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < maxLen; i++) {
    const ab = aBytes[i % aBytes.length] ?? 0;
    const bb = bBytes[i % bBytes.length] ?? 0;
    diff |= ab ^ bb;
  }
  return diff === 0;
}

export function extractAdminTokenFromRequest<
  E extends { Bindings: AdminAuthBindings },
>(c: Context<E>): string | null {
  const authHeader = c.req.header('Authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer.length > 0) return bearer;
  }

  const cookieToken = getCookie(c, ADMIN_COOKIE_NAME);
  if (cookieToken && cookieToken.length > 0) {
    return cookieToken;
  }

  return null;
}

export function isAdminRequest<E extends { Bindings: AdminAuthBindings }>(
  c: Context<E>,
): boolean {
  const expected = c.env.ADMIN_TOKEN;
  if (!expected || expected.length === 0) {
    return false;
  }
  const candidate = extractAdminTokenFromRequest(c);
  if (!candidate) {
    return false;
  }
  return timingSafeEqualStrings(candidate, expected);
}

export function requireAdmin<
  E extends { Bindings: AdminAuthBindings },
>(): MiddlewareHandler<E> {
  return async (c, next) => {
    if (isAdminRequest(c)) {
      // Defense-in-depth CSRF check for cookie-authenticated state-changing requests
      const hasBearer = (c.req.header('Authorization') ?? '').startsWith('Bearer ');
      const origin = c.req.header('Origin');
      const secFetchSite = c.req.header('Sec-Fetch-Site');
      if (!hasBearer && c.req.method !== 'GET' && c.req.method !== 'HEAD') {
        if (secFetchSite === 'cross-site') {
          return c.json({ error: 'Cross-site request rejected' }, 403);
        }
        if (origin) {
          try {
            if (new URL(origin).origin !== new URL(c.req.url).origin) {
              return c.json({ error: 'Cross-origin request rejected' }, 403);
            }
          } catch {
            return c.json({ error: 'Invalid Origin' }, 403);
          }
        }
      }
      await next();
      c.header('X-Frame-Options', 'DENY');
      c.header('X-Content-Type-Options', 'nosniff');
      c.header('Referrer-Policy', 'same-origin');
      c.header('Cache-Control', 'no-store');
      return;
    }

    const isApi = c.req.path.startsWith('/api/');
    const acceptsJson = (c.req.header('Accept') ?? '').includes('application/json');

    if (c.req.method === 'GET' && !isApi && !acceptsJson) {
      return c.redirect(`${adminBasePath(c.env)}/login`, 302);
    }

    return c.json({ error: 'Unauthorized' }, 401);
  };
}

function AdminLoginPage(props: {
  appTitle: string;
  theme: string;
  adminBase: string;
  errorMessage?: string;
}) {
  const css = getSharedCss(props.theme);
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{props.appTitle} — Admin Sign In</title>
        <link rel="icon" href={FAVICON_DATA_URI} />
        <style dangerouslySetInnerHTML={{ __html: css }} />
        <style
          dangerouslySetInnerHTML={{
            __html: `
          .login-wrap { min-height: 100vh; display: grid; place-items: center; padding: 20px; }
          .login-card { width: 100%; max-width: 400px; }
          .login-title { margin: 0 0 6px; font-size: 1.25rem; }
          .login-sub { margin: 0 0 20px; font-size: 0.9rem; }
          .form-stack { display: grid; gap: 14px; }
          .back-link { display: inline-block; margin-top: 16px; font-size: 0.875rem; }
        `,
          }}
        />
      </head>
      <body>
        <main class="login-wrap">
          <section class="card login-card" aria-labelledby="login-heading">
            <h1 id="login-heading" class="login-title">
              {props.appTitle} Admin
            </h1>
            <p class="muted login-sub">
              Enter your admin password (shown in your terminal during setup or saved in{' '}
              <span class="mono">.dev.vars</span>).
            </p>
            {props.errorMessage ? (
              <p class="alert-error" role="alert">
                {props.errorMessage}
              </p>
            ) : null}
            <form method="post" action={`${props.adminBase}/login`} class="form-stack">
              <div>
                <label class="label" for="admin-token">
                  Admin Token
                </label>
                <input
                  id="admin-token"
                  name="token"
                  type="password"
                  class="input mono"
                  autocomplete="current-password"
                  required
                />
              </div>
              <button type="submit" class="btn btn-primary">
                Sign in
              </button>
            </form>
            <a href="/" class="muted back-link">
              ← Back to public page
            </a>
          </section>
        </main>
      </body>
    </html>
  );
}

export function registerAdminAuthRoutes<
  E extends { Bindings: AdminAuthBindings },
>(
  app: Hono<E>,
  options: {
    appTitle: string;
    getTheme?: (c: Context<E>) => Promise<string | null> | string | null;
  },
): void {
  const resolve = async (c: Context<E>) => {
    const raw = options.getTheme ? await options.getTheme(c) : null;
    return resolveTheme(raw);
  };

  app.get('/admin/login', async (c) => {
    const base = adminBasePath(c.env);
    if (isAdminRequest(c)) {
      return c.redirect(base, 302);
    }
    const theme = await resolve(c);
    const hasError = c.req.query('error') === '1';
    return c.html(
      <AdminLoginPage
        appTitle={options.appTitle}
        theme={theme}
        adminBase={base}
        errorMessage={hasError ? 'Invalid admin token.' : undefined}
      />,
    );
  });

  app.post('/admin/login', async (c) => {
    const base = adminBasePath(c.env);
    const theme = await resolve(c);
    const body = await c.req.parseBody();
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    const expected = c.env.ADMIN_TOKEN ?? '';

    if (!expected || !timingSafeEqualStrings(token, expected)) {
      return c.html(
        <AdminLoginPage
          appTitle={options.appTitle}
          theme={theme}
          adminBase={base}
          errorMessage="Invalid admin token."
        />,
        401,
      );
    }

    const isHttps = new URL(c.req.url).protocol === 'https:';
    setCookie(c, ADMIN_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: isHttps,
      path: '/',
      maxAge: 60 * 60 * 24 * 7,
    });
    return c.redirect(base, 302);
  });

  app.post('/admin/logout', (c) => {
    const base = adminBasePath(c.env);
    const isHttps = new URL(c.req.url).protocol === 'https:';
    deleteCookie(c, ADMIN_COOKIE_NAME, {
      path: '/',
      secure: isHttps,
      sameSite: 'Lax',
    });
    return c.redirect(`${base}/login`, 302);
  });
}

export function mountAdminArea<
  E extends { Bindings: AdminAuthBindings },
>(
  mainApp: Hono<E>,
  options: {
    appTitle: string;
    getTheme?: (c: Context<E>) => Promise<string | null> | string | null;
  },
  registerRoutes: (adminApp: Hono<E>) => void,
): void {
  const adminApp = new Hono<E>();
  const resolve = async (c: Context<E>) => {
    const raw = options.getTheme ? await options.getTheme(c) : null;
    return resolveTheme(raw);
  };

  adminApp.get('/login', async (c) => {
    const base = adminBasePath(c.env);
    if (isAdminRequest(c)) {
      return c.redirect(base, 302);
    }
    const theme = await resolve(c);
    const hasError = c.req.query('error') === '1';
    return c.html(
      <AdminLoginPage
        appTitle={options.appTitle}
        theme={theme}
        adminBase={base}
        errorMessage={hasError ? 'Invalid admin token.' : undefined}
      />,
    );
  });

  adminApp.post('/login', async (c) => {
    const base = adminBasePath(c.env);
    const theme = await resolve(c);
    const body = await c.req.parseBody();
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    const expected = c.env.ADMIN_TOKEN ?? '';

    if (!expected || !timingSafeEqualStrings(token, expected)) {
      return c.html(
        <AdminLoginPage
          appTitle={options.appTitle}
          theme={theme}
          adminBase={base}
          errorMessage="Invalid admin token."
        />,
        401,
      );
    }

    const isHttps = new URL(c.req.url).protocol === 'https:';
    setCookie(c, ADMIN_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: isHttps,
      path: '/',
      maxAge: 60 * 60 * 24 * 7,
    });
    return c.redirect(base, 302);
  });

  adminApp.post('/logout', (c) => {
    const base = adminBasePath(c.env);
    const isHttps = new URL(c.req.url).protocol === 'https:';
    deleteCookie(c, ADMIN_COOKIE_NAME, {
      path: '/',
      secure: isHttps,
      sameSite: 'Lax',
    });
    return c.redirect(`${base}/login`, 302);
  });

  adminApp.use('/', requireAdmin());
  adminApp.use('/api/*', requireAdmin());
  registerRoutes(adminApp);

  mainApp.all('*', async (c, next) => {
    const baseSlug = resolveAdminBasePath(c.env);
    const prefix = `/${baseSlug}`;
    const url = new URL(c.req.url);

    let subPath: string | null = null;
    if (url.pathname === prefix || url.pathname.startsWith(`${prefix}/`)) {
      subPath = url.pathname.slice(prefix.length) || '/';
    } else if (baseSlug === 'admin' && url.pathname.startsWith('/api/admin/')) {
      subPath = `/api/${url.pathname.slice('/api/admin/'.length)}`;
    }

    if (subPath !== null) {
      const rewrittenUrl = new URL(c.req.url);
      rewrittenUrl.pathname = subPath;
      const req = new Request(rewrittenUrl.toString(), c.req.raw);
      let execCtx: Parameters<typeof adminApp.fetch>[2];
      try {
        execCtx = c.executionCtx as Parameters<typeof adminApp.fetch>[2];
      } catch {
        execCtx = undefined;
      }
      return adminApp.fetch(req, c.env, execCtx);
    }

    await next();
  });
}
