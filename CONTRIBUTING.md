# Contributing to ihatesaas

Thanks for helping people cancel recurring SaaS subscriptions!

Before opening a PR, skim [AGENTS.md](AGENTS.md) — it holds the architecture map and security invariants this repo enforces.

## Non-Negotiable Rules

1. **Zero AI / LLM dependencies:** Everything runs deterministically with zero AI keys or runtime AI calls.
2. **Single-owner personal software only:** No multi-tenant orgs, Stripe billing, RBAC, or SAML/SSO.
3. **Self-contained scaffolded apps:** Templates must not import from the monorepo at runtime (`hydrate.ts` copies `_shared/` and rewrites imports).
4. **Security invariants:** Parameterized SQL (`.bind(...)`) only, `http:`/`https:` URL validation via `_shared/url.ts`, constant-time admin auth via `_shared/auth.tsx`, no secrets in `0002_seed.sql` or `wrangler.toml`, and CSV formula-injection escaping on exports.
5. **Cloudflare Free Tier & lean UI:** Keep each template purpose-built (`hono/jsx` SSR + minimal vanilla JS, `< 8 KB` CSS, inline SVGs, 3 themes: `midnight-dark`, `minimal-light`, `paper`), with no public admin links on visitor pages.

## Local Setup

Use **Node 24** (matches CI; see `.nvmrc`) and **npm**:

```bash
git clone https://github.com/<your-username>/ihatesaas.git
cd ihatesaas
npm ci
npm run typecheck
npm run build
npm test
```

To run the local CLI:

```bash
npm run cli -- --help
npm run cli -- list
```

## Making Changes

1. **Branch from `main`** using a short prefix: `feat/...`, `fix/...`, `docs/...`, or `chore/...`.
2. **Keep PRs focused** on one change or bug fix.
3. **Add/update tests** in `tests/` (fixtures for adapters, `node:sqlite` tests for templates).
4. **Run checks before pushing:**
   ```bash
   npm run typecheck && npm run build && npm test
   ```
5. **Never push directly to `main`.** Open a pull request — CI (`verify`) must pass before merging.

## Commit & PR Titles

PRs are squash-merged into `main` using the PR title. Follow Conventional Commits:

- `feat:` new adapter, template feature, or CLI capability
- `fix:` bug fix or edge-case fix
- `security:` auth, validation, escaping, or secret-handling fix
- `docs:` README, guides, or screenshots
- `chore:` CI, dependencies, tooling, or releases

## Proposing a New SaaS Target

Open a **New SaaS Adapter** issue before writing code so we can align on:
- Whether it fits single-owner Cloudflare Workers + D1 Free Tier limits
- Deterministic migration format (API / CSV / JSON export)
- Clean default Worker name (`links`, `forms`, `go`, `status`, `cal`, etc.)

## Questions

Use [GitHub Discussions](https://github.com/pranshugupta01/ihatesaas/discussions) for setup help, ideas, and general questions.
