# Security Policy

## Supported Versions

Only the latest published version of `ihatesaas` on npm receives security fixes.

| Version | Supported |
|---|---|
| `0.1.x` (latest) | Yes |

## Reporting a Vulnerability

**Please do not open a public GitHub issue for security vulnerabilities.**

Use GitHub **Private Vulnerability Reporting**:
<https://github.com/pranshugupta01/ihatesaas/security/advisories/new>

Include:
- A clear description of the issue and affected area (`packages/cli` or `templates/<target>`)
- Steps to reproduce or a minimal proof of concept
- Any suggested fix or mitigation

You can expect an initial acknowledgment within 72 hours. Once verified, a fix will be released on npm and credited if you wish.

## Security Expectations in This Repo

- Never commit SaaS API keys, `ADMIN_TOKEN`, `ADMIN_PATH`, `.dev.vars`, or webhook URLs.
- All runtime D1 queries must be parameterized with `.bind(...)`.
- All external URLs must be validated through `templates/_shared/url.ts` (`http:`/`https:` only).
