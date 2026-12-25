# Contributing

## Workflow

- **Trunk-based:** branch from **`main`**, keep branches short-lived (merge within a few days when possible).
- **Branch names:** `feature/short-topic`, `fix/short-topic`, `chore/short-topic`, `refactor/short-topic`, `phase/N-short-name` when following the implementation plan.
- **PRs:** one logical change per PR when you can; do not mix large refactors with feature work.
- **Phase-sized work:** see [docs/guides/phase-pr-playbook.md](docs/guides/phase-pr-playbook.md) for plan-aligned branches, **atomic commits per phase**, **agent context brain dumps**, and verification commands per phase.
- **First commit (no history yet):** [docs/guides/initial-import.md](docs/guides/initial-import.md) — explicit `git add` list and files to omit.

## Before you open a PR

```bash
pnpm install
REDIS_URL=redis://localhost:6379 pnpm check
```

`pnpm check` runs the same checks as CI, in parallel: `lint`, `typecheck`, `test:coverage` and `verify:publishability` (build, pack, and install in a test project). You can also run each one alone.

The tests need Redis 6.0 or later. Without `REDIS_URL`, the tests that need a real Redis are skipped. CI always runs them.

`pnpm install` runs **`prepare`** → **Husky** installs Git hooks. Commits run **lint-staged** (`eslint --fix` on staged `.ts` / `.mjs`). To skip hooks once: `git commit --no-verify`. In environments without `.git` (some Docker builds), use `HUSKY=0 pnpm install`.

## CI

One workflow, [`.github/workflows/ci.yml`](.github/workflows/ci.yml):

| Job | Runs on | Fails when |
| --- | --- | --- |
| `lint`, `test` | every pull request, `main` | a part of `pnpm check` fails |
| `audit` | every pull request | the pull request adds a dependency with a known high or critical vulnerability |
| `audit` | `main` | any dependency has one |
| `release` | `main`, after `lint` and `test` pass | the version pull request or the publish fails |

A new advisory about code that is already on `main` does not block pull requests. **Dependabot alerts** report it by email, also when nobody pushes. Keep them on: **Settings → Advanced Security → Dependabot alerts** and **Dependabot security updates**.

**Dependabot** ([`.github/dependabot.yml`](.github/dependabot.yml)) opens one pull request per week for all small updates, and one for each big version jump.

## Commits

Prefer [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `chore:`, …). Messages should explain **why**, not only what (the diff shows what).

## Releases and versioning

- User-facing package changes should include a **Changeset**: `pnpm changeset` (see [Changesets](https://github.com/changesets/changesets)).
- Full publish flow: [docs/publishing.md](docs/publishing.md).
- Pre-release checklist: [docs/release-readiness-checklist.md](docs/release-readiness-checklist.md).

## Security

- Never commit secrets, `.env` files, or tokens. Use [`.env.example`](.env.example) only for **names** of variables, not real values.
- If you introduce new secret-bearing config, document the variable in `.env.example` and in the relevant guide under `docs/guides/`.

## Docs and decisions

- Material behavior or policy changes: update `docs/guides/` or add an ADR under `docs/decisions/` when the choice is hard to reverse.
