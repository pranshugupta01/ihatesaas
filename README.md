<div align="center">

# `ihatesaas`

**Cancel $79+/mo in recurring SaaS subscriptions. Own fast, single-owner replacements for `$0.00/mo` on Cloudflare Workers + D1.**

[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Hono v4](https://img.shields.io/badge/Hono-v4-E36002?style=flat-square&logo=hono&logoColor=white)](https://hono.dev/)
[![Cloudflare Workers + D1](https://img.shields.io/badge/Cloudflare-Workers%20%2B%20D1-F38020?style=flat-square&logo=cloudflare&logoColor=white)](https://developers.cloudflare.com/workers/)
[![Node >= 22.19](https://img.shields.io/badge/Node-%3E%3D%2022.19-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org/)
[![Zero AI Keys](https://img.shields.io/badge/AI%20API%20Keys-0%20Required-22C55E?style=flat-square)](#core-principles)

[![GitHub Sponsors](https://img.shields.io/badge/GitHub%20Sponsors-pranshugupta01-EA4AAA?style=flat-square&logo=githubsponsors&logoColor=white)](https://github.com/sponsors/pranshugupta01)
[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-pranshugupta-FFDD00?style=flat-square&logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/pranshugupta)

<br />

```bash
npx ihatesaas
```

<br />

<img src="docs/assets/kill-receipt.svg" alt="ihatesaas Kill Receipt" width="760" />

</div>

---

## What Is `ihatesaas`?

`ihatesaas` is a **100% local, zero-AI-dependency TypeScript CLI** that helps indie founders and individuals stop paying monthly rent for simple utility SaaS tools:

1. **Extracts** your existing links, forms, monitors, schedules, and responses from **5 paid SaaS tools** (`linktree`, `typeform`, `bitly`, `uptimerobot`, `calendly`) using deterministic adapters (API or CSV/JSON fallback).
2. **Hydrates** a self-contained, purpose-built **Hono v4 + Cloudflare Workers + D1 SQLite** micro-app pre-seeded with your real data.
3. **Deploys** directly to **your own Cloudflare Free Tier account** (`$0.00/mo`) with optional custom-domain HTTPS (`links.yourdomain.com`, `cal.yourdomain.com`, etc.).
4. **Prints a shareable Kill Receipt** (`ASCII` + `1200×675` SVG) totaling your monthly and annual savings.

---

## Live Screenshots (`--demo` out of the box)

Every escape kit ships its own crisp, mobile-first UI rendered server-side with `hono/jsx` (`< 8 KB` CSS, uniform inline SVG icons, zero client framework bloat) and 3 built-in themes (`midnight-dark`, `minimal-light`, `paper`).

<table width="100%">
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/linktree.png" alt="Linktree replacement UI" width="100%" />
      <br /><br />
      <strong>Linktree → <code>links.yourdomain.com</code></strong><br />
      <sub>Bio profile, local avatar asset, click tracking in D1, and private profile/link editor.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/typeform.png" alt="Typeform replacement UI" width="100%" />
      <br /><br />
      <strong>Typeform → <code>forms.yourdomain.com</code></strong><br />
      <sub>1-question keyboard flow (<code>Enter</code> / <code>A–Z</code> / <code>1–5</code>), validation, and CSV export.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/uptimerobot.png" alt="UptimeRobot replacement Status Page UI" width="100%" />
      <br /><br />
      <strong>UptimeRobot → <code>status.yourdomain.com</code></strong><br />
      <sub>5-minute Cron checks (up to 40 URLs), 90-day uptime bars, and transition alerts.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/calendly.png" alt="Calendly replacement booking UI" width="100%" />
      <br /><br />
      <strong>Calendly → <code>cal.yourdomain.com</code></strong><br />
      <sub>Auto browser-timezone picker, zero-OAuth <code>.ics</code> busy-slot check, and <code>.ics</code> invites.</sub>
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center" valign="top">
      <img src="docs/assets/bitly-admin.png" alt="Bitly replacement link manager UI" width="720" />
      <br /><br />
      <strong>Bitly → <code>go.yourdomain.com</code></strong><br />
      <sub>Instant <code>302</code> redirects, country/referrer logs in D1, inline QR preview modal, and zero-dependency ISO 18004 SVG QR codes at <code>/:slug/qr.svg</code>.</sub>
    </td>
  </tr>
</table>

### Built-in Themes (`--theme midnight-dark | minimal-light | paper`)

<table width="100%">
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/linktree-light.png" alt="Linktree minimal-light theme" width="100%" />
      <br /><br />
      <strong><code>minimal-light</code> (Apple / Cal.com Light)</strong><br />
      <sub>Porcelain canvas (<code>#F5F5F7</code>), floating shadowed cards, and Apple Blue focus rings.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/calendly-light.png" alt="Calendly minimal-light theme" width="100%" />
      <br /><br />
      <strong><code>minimal-light</code> Unified 3-Pane Booking</strong><br />
      <sub>Cal.com-style bordered container with crisp hairline pane dividers.</sub>
    </td>
  </tr>
</table>

---

## Quick Start

Requires **Node 24 LTS** (`>= 22.19`) from [nodejs.org](https://nodejs.org/en/download). On Windows PowerShell, use `npx.cmd ihatesaas` if `npx` is blocked.

Run **one interactive command** with zero flags to pick your tool, start fresh or migrate your existing data, choose a theme, set your admin path, and deploy:

```bash
npx ihatesaas
```

Prefer flags directly? Power-user commands work too:

```bash
# 1. See all supported SaaS targets and estimated savings
npx ihatesaas list

# 2. Scaffold a pre-seeded micro-app (or pass --fresh to start from scratch)
npx ihatesaas calendly --demo --theme midnight-dark

# 3. Apply local D1 migrations + seed SQL and boot Wrangler on :8787
cd ihatesaas-calendly
npx ihatesaas dev

# 4. Deploy straight to your Cloudflare Free account ($0.00/mo)
npx ihatesaas deploy

# 5. Export your shareable Kill Receipt card
npx ihatesaas receipt --svg ./kill-receipt.svg
```

---

## The 5 Launch Escape Kits

| Target | Replaces | Extraction Method | Core Features Shipped (The 20% That Matters) | Intentionally Cut |
| :--- | :--- | :--- | :--- | :--- |
| **`linktree`** | $7–$35/mo | Public `linktr.ee/<handle>` URL (no login) | Bio profile, local avatar download (`public/avatar.*`), ordered link cards, `/go/:id` D1 click tracking, private profile/link editor & theme switcher | Commerce shops, affiliate payouts, team workspaces |
| **`typeform`** | $39–$79/mo | Typeform Personal Access Token or `--csv` | Full-screen 1-question keyboard flow (`Enter`, `Shift+Enter`, `A–Z`, `Y/N`, `1–5`), server validation, unlimited D1 responses, CSV export, alerts | Complex branching calculators, CRM sync, Stripe payments |
| **`bitly`** | $10–$35/mo | Bitly v4 Access Token or `--csv` | Instant `302` redirects, custom slugs, ISO 18004 SVG QR codes (`/:slug/qr.svg`), country/referrer D1 analytics, private link manager | Branded campaign workspaces, bulk SMS |
| **`uptimerobot`** | $9–$35/mo | UptimeRobot API key or `--file` (`.json`/`.csv`) | 5-min Cloudflare Cron Trigger parallel HTTP checks (up to 40 URLs), 90-day Status Page & auto-pruned logs, `/api/status.json`, transition-only alerts | Multi-region probes, phone/SMS calls, TCP sockets |
| **`calendly`** | $10–$12/mo | Calendly v2 Token or `--csv` (+ optional `.ics`) | Unlimited 1-on-1 event types, host settings, weekly hours, timezone picker + `12h`/`24h` toggle, zero-OAuth `.ics` busy-slot check, `409` double-book guard, `.ics` + Google Cal | Round-robin team routing, paid bookings, Zoom API |

---

## Architecture

Every generated project is **100% self-contained** and runs directly on your own Cloudflare Free account with zero runtime dependency on external SaaS backends.

```mermaid
flowchart LR
  SaaS["Paid SaaS<br/>(API / Public URL / CSV)"] -->|"In-memory extraction<br/>+ Zod validation"| CLI["ihatesaas CLI<br/>(Local Machine)"]
  CLI -->|"sql-escape + hydrate"| App["./ihatesaas-&lt;target&gt;<br/>(Hono v4 + D1 + Wrangler)"]
  App -->|"npx ihatesaas deploy"| CF["Your Cloudflare Free Account<br/>Worker + D1 SQLite ($0.00/mo)"]
```

### Cloudflare Free Tier Budget

All 5 templates are engineered to fit comfortably inside Cloudflare's free limits:

* **Workers:** 100,000 requests/day, 10ms CPU/request, 50 outbound subrequests/invocation (`uptimerobot` enforces a 40-monitor cap), 5 Cron Triggers.
* **D1 SQLite:** 10 databases, 500 MB max per DB (`uptimerobot` auto-prunes check rows older than 90 days), 5M reads/day, 100K writes/day.
* **Zero paid bindings:** No Durable Objects, Queues, or R2 required.

---

## CLI Command Reference

| Command | Description |
| :--- | :--- |
| `ihatesaas list` | Lists all 5 supported targets, typical monthly cost replaced, extraction method, and quick-start commands. |
| `ihatesaas <target> [options]` | Extracts data from `<target>` (`linktree`, `typeform`, `bitly`, `uptimerobot`, `calendly`) and scaffolds a standalone Worker project. Alias: `ihatesaas escape <target>`. |
| `ihatesaas dev [dir]` | Installs runtime dependencies if needed, applies local D1 migrations (`--local -y`), and boots `wrangler dev --port 8787`. |
| `ihatesaas deploy [dir]` | Checks `wrangler whoami` (runs `wrangler login` if needed), provisions D1 if `database_id` is a placeholder, runs remote migrations, uploads secrets via `wrangler secret put`, deploys, and logs your Kill Receipt. |
| `ihatesaas receipt [--svg <path>]` | Reads `~/.ihatesaas/history.json`, prints the ASCII Kill Receipt, and optionally writes a `1200×675` dark-mode SVG card. |

### Options for `ihatesaas <target>`

* `--out <dir>` — Output directory (default: `./ihatesaas-<target>`)
* `--name <worker>` — Cloudflare Worker URL prefix (default: `links`, `forms`, `go`, `status`, or `cal`)
* `--admin-path <slug>` — Custom admin URL path (default: random `manage-<hex>`)
* `--theme <name>` — Built-in UI theme: `midnight-dark` (default), `minimal-light`, or `paper`
* `--csv <path>` / `--file <path>` — Local `.csv` or `.json` export fallback instead of live API fetch
* `--fresh` — Start fresh with your own details (no existing SaaS account required)
* `--demo` — Generate the app immediately with realistic sample data (zero credentials required)

---

## Core Principles & Security

* **Zero AI / LLM API Keys:** Everything runs deterministically — no OpenAI, Anthropic, or Gemini keys are ever needed to extract, seed, or host.
* **Single-Owner Personal Software:** No multi-tenant organizations, Stripe billing, RBAC, or SAML. Admin routes are mounted on a custom `ADMIN_PATH` (default `/admin` only when unset; `/admin` returns `404` when configured) and protected by `ADMIN_TOKEN` (custom password or generated 32-char token, checked via constant-time Bearer header or `HttpOnly; SameSite=Lax` cookie with `Origin` + `Sec-Fetch-Site` CSRF guards).
* **Strict Secret Hygiene:** SaaS API tokens stay in memory during extraction only and are never written to `migrations/0002_seed.sql` or `wrangler.toml`. Private `ADMIN_TOKEN`, `ADMIN_PATH`, `ICAL_URL`, and notification keys live in `.dev.vars` (`0600`, gitignored) locally and Cloudflare Worker Secrets in production. Keep generated project folders private since `0002_seed.sql` may contain imported user data.
* **SQL Injection & Open-Redirect Defense:** Seed generation escapes quotes and control characters deterministically (`sql-escape.ts`), every runtime D1 query uses `.bind(...)`, and all redirect/link URLs are validated strictly for `http:` / `https:` schemes.

---

## Optional Zero-Cost Notifications & Custom Domains

### Notifications (All Optional)

Push any combination of these secrets via `wrangler secret put <KEY>` (or add them to `.dev.vars` locally) to receive form submissions, new meeting bookings, or uptime down/recovery alerts:

| Channel | Required Worker Secrets |
| :--- | :--- |
| **Discord / Slack / Webhook** | `NOTIFY_WEBHOOK_URL` |
| **Telegram** | `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` |
| **Email (Resend Free Tier)** | `RESEND_API_KEY` + `OWNER_EMAIL` |

### Custom Domains (`$0.00/mo`)

Attach any domain managed on Cloudflare DNS under **Cloudflare Dashboard → Workers & Pages → `<your-worker>` → Settings → Domains & Routes**:

* `links.yourdomain.com` (`linktree`)
* `forms.yourdomain.com` (`typeform`)
* `go.yourdomain.com` (`bitly`)
* `status.yourdomain.com` (`uptimerobot`)
* `cal.yourdomain.com` (`calendly`)

---

## Local Development & Testing

```bash
# Install monorepo dependencies
npm install

# Typecheck CLI and all 5 Worker templates
npm run typecheck

# Build CLI bundle (packages/cli/dist)
npm run build

# Run full Vitest suite (SQL escaping, Phase 1 utilities, 5 adapters + fixtures, 5 templates against node:sqlite)
npm test
```

### Repository Structure

```text
ihatesaas/
├── packages/cli/src/
│   ├── adapters/       # Deterministic extractors (linktree, typeform, bitly, uptimerobot, calendly)
│   ├── commands/       # list, escape, dev, deploy, receipt, wrangler helpers
│   ├── receipt/        # ~/.ihatesaas/history.json store + ASCII/SVG receipt renderer
│   └── scaffold/       # sql-escape.ts & self-contained project hydrator
├── templates/
│   ├── _shared/        # Constant-time auth.tsx, icons.tsx, notify.ts, themes.ts, url.ts
│   ├── linktree/       # Hono + D1 bio-link Worker
│   ├── typeform/       # Hono + D1 conversational keyboard-flow Worker
│   ├── bitly/          # Hono + D1 short-link & ISO 18004 SVG QR Worker
│   ├── uptimerobot/    # Hono + D1 5-min Cron monitor & 90-day Status Page Worker
│   └── calendly/       # Hono + D1 booking, slot calculator & RFC 5545 .ics Worker
└── tests/              # Offline anonymized fixtures, node:sqlite D1 shim, unit & template suites
```

---

## Support

If `ihatesaas` saved you money on recurring SaaS subscriptions, consider supporting development:

[![GitHub Sponsors](https://img.shields.io/badge/GitHub%20Sponsors-pranshugupta01-EA4AAA?style=flat-square&logo=githubsponsors&logoColor=white)](https://github.com/sponsors/pranshugupta01)
[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-pranshugupta-FFDD00?style=flat-square&logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/pranshugupta)
