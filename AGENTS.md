# AGENTS.md — `ihatesaas`

## Overview

`ihatesaas` is a zero-AI-dependency TypeScript CLI (`npx ihatesaas`) with an interactive setup wizard (`Start fresh`, `Migrate`, or `Preview demo`) that extracts data from 5 paid SaaS tools (**Linktree**, **Typeform**, **Bitly**, **UptimeRobot**, **Calendly**), hydrates self-contained **Hono v4 + Cloudflare Workers + D1 SQLite** micro-apps (`links`, `forms`, `go`, `status`, `cal` or `--name`), and deploys them to the user's own Cloudflare Free Tier (`$0.00/mo`).

* **Creator Backend:** None. The CLI runs 100% locally.
* **Deployed User Apps:** Single-owner Worker + D1 SQLite per escaped tool, staying within Cloudflare Free Tier limits (100K req/day, 10ms CPU/req, 50 outbound subrequests/invocation, 500 MB/DB).

## Non-Negotiable Product Rules

1. **Zero LLM / AI Keys:** All extraction, seeding, and templates must work 100% deterministically with zero AI runtime calls.
2. **Single-Owner Personal Software Only:** Never add multi-tenant orgs, Stripe billing, RBAC, or SAML/SSO. Every app belongs to one owner protected by `ADMIN_TOKEN`.
3. **Purpose-Built UI Per Tool:** Keep each template tailored to its use case (`hono/jsx` SSR + minimal vanilla JS, `< 8 KB` CSS, inline SVGs, 3 themes: `midnight-dark` default, `minimal-light`, `paper`, with no public admin links on visitor pages).
4. **Self-Contained Output:** Scaffolded `./ihatesaas-<target>` apps must have zero runtime dependency on this monorepo (`hydrate.ts` copies `_shared/` and rewrites relative imports).

## Repository Layout

```text
ihatesaas/
├── .gitignore
├── AGENTS.md
├── README.md
├── docs/assets/                   # README screenshots & kill-receipt.svg
├── packages/cli/src/
│   ├── bin.ts                     # Commander CLI entry point
│   ├── adapters/                  # types.ts, utils.ts, linktree, typeform, bitly, uptimerobot, calendly
│   ├── commands/                  # wizard, escape, dev, deploy, receipt, list, wrangler
│   ├── receipt/                   # store.ts (~/.ihatesaas/history.json) & render.ts (ASCII + SVG)
│   └── scaffold/                  # hydrate.ts & sql-escape.ts
├── templates/
│   ├── _shared/                   # auth.tsx, icons.tsx, notify.ts, themes.ts, url.ts
│   └── {linktree,typeform,bitly,uptimerobot,calendly}/
│       ├── migrations/0001_init.sql
│       └── src/index.tsx
└── tests/
    ├── fixtures/                  # Anonymized offline fixtures for all 5 services
    ├── helpers/d1-shim.ts         # Node built-in node:sqlite D1Database test shim
    ├── sql-escape.test.ts
    ├── phase1.test.ts
    ├── adapters.test.ts
    └── templates.test.ts
```

## Security & Engineering Invariants

1. **Parameterized SQL Only:** Every runtime D1 query must use `.bind(...)`. Never interpolate user input into SQL strings.
2. **Deterministic Seed Escaping (`sql-escape.ts`):** Escape `' -> ''`, strip `\0`, and encode control characters via `char(n)` so `0002_seed.sql` stays single-line and safe.
3. **Strict Secret Hygiene:** SaaS API tokens stay in memory during extraction only and must never be written to `0002_seed.sql` or `wrangler.toml`. `ADMIN_TOKEN`, `ADMIN_PATH`, `ICAL_URL`, and optional notification keys (`RESEND_API_KEY`, `OWNER_EMAIL`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `NOTIFY_WEBHOOK_URL`) belong only in `.dev.vars` (`0600`, gitignored) and Cloudflare Worker Secrets (deployed atomically via `--secrets-file`).
4. **Auth & CSRF (`_shared/auth.tsx`):** Mount admin routes via `mountAdminArea()` + `requireAdmin()` on `ADMIN_PATH` (defaulting to `/admin` only when unset; `/admin` returns `404` when a custom path is configured), enforcing constant-time Bearer/`HttpOnly; SameSite=Lax` cookie auth, `Origin` + `Sec-Fetch-Site` CSRF checks, and `X-Frame-Options: DENY` / `X-Content-Type-Options: nosniff` / `no-store` headers.
5. **XSS & Open-Redirect Prevention:**
   * Validate all stored/redirect/monitor/iCal/webhook URLs with `_shared/url.ts` (`http:` and `https:` only).
   * In `hono/jsx`, always pass inline `<style>` / `<script>` strings via `dangerouslySetInnerHTML={{ __html: ... }}` and escape `<` as `\u003c` in embedded `JSON.stringify(...)` payloads.
   * Escape CSV cells against formula injection (`=`, `+`, `-`, `@`, `\t`, `\r`) and sanitize `Content-Disposition` filenames.
6. **Cloudflare Free Limits:** Cap `uptimerobot` at 40 monitors per Worker and auto-prune `checks` older than 90 days.

## Verification Commands

```bash
npm run typecheck   # tsc --noEmit for packages/cli and templates/*
npm run build       # compiles packages/cli/dist
npm test            # vitest run (unit, fixture, and node:sqlite template tests)
```
