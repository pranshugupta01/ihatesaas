import type { Context, Hono, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { FAVICON_DATA_URI, getSharedCss, resolveTheme } from './themes.js';

export const ADMIN_COOKIE_NAME = 'ihatesaas_admin';

export interface AdminAuthBindings {
  ADMIN_TOKEN?: string;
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
      return c.redirect('/admin/login', 302);
    }

    return c.json({ error: 'Unauthorized' }, 401);
  };
}

function AdminLoginPage(props: {
  appTitle: string;
  theme: string;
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
              Enter your <span class="mono">ADMIN_TOKEN</span> from{' '}
              <span class="mono">.dev.vars</span> or Cloudflare secrets.
            </p>
            {props.errorMessage ? (
              <p class="alert-error" role="alert">
                {props.errorMessage}
              </p>
            ) : null}
            <form method="post" action="/admin/login" class="form-stack">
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
    if (isAdminRequest(c)) {
      return c.redirect('/admin', 302);
    }
    const theme = await resolve(c);
    const hasError = c.req.query('error') === '1';
    return c.html(
      <AdminLoginPage
        appTitle={options.appTitle}
        theme={theme}
        errorMessage={hasError ? 'Invalid admin token.' : undefined}
      />,
    );
  });

  app.post('/admin/login', async (c) => {
    const theme = await resolve(c);
    const body = await c.req.parseBody();
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    const expected = c.env.ADMIN_TOKEN ?? '';

    if (!expected || !timingSafeEqualStrings(token, expected)) {
      return c.html(
        <AdminLoginPage
          appTitle={options.appTitle}
          theme={theme}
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
    return c.redirect('/admin', 302);
  });

  app.post('/admin/logout', (c) => {
    const isHttps = new URL(c.req.url).protocol === 'https:';
    deleteCookie(c, ADMIN_COOKIE_NAME, {
      path: '/',
      secure: isHttps,
      sameSite: 'Lax',
    });
    return c.redirect('/admin/login', 302);
  });
}
