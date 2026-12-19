## Summary

<!-- What changed and why? Link any related issue (`Fixes #123`). -->

## Type of change

- [ ] `feat:` new feature or adapter
- [ ] `fix:` bug fix
- [ ] `security:` auth, validation, escaping, or secret-handling fix
- [ ] `docs:` documentation / README / screenshots
- [ ] `chore:` CI, dependencies, tooling

## Checklist

- [ ] Zero AI / LLM dependencies or runtime AI calls added
- [ ] Single-owner scope preserved (no multi-tenant orgs, billing, RBAC, or SSO)
- [ ] Runtime D1 queries use `.bind(...)` only and URLs are validated with `_shared/url.ts`
- [ ] No secrets, tokens, `.dev.vars`, `AGENTS.local.md`, or unrelated files included
- [ ] `npm run typecheck && npm run build && npm test` passes locally
- [ ] Added/updated tests (and before/after screenshots if UI changed)
