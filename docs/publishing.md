# Publishing to npm

Industry-standard flow for this repo: **Changesets** + **`changesets/action`** (the `release` job in [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)) + npm **trusted publishing**. There is no npm token.

## 1. Canonical GitHub URL

Manifests must match the real GitHub remote.

```bash
pnpm sync-repo-url
```

This runs [`scripts/sync-repository-url.mjs`](../scripts/sync-repository-url.mjs) and rewrites `repository`, `bugs`, and `homepage` in the root and every `packages/*/package.json` from `git remote get-url origin` (SSH or HTTPS).

If you have no `origin` yet, add it first, then run the command.

**Renaming the GitHub repository** (for example dropping a `-v2` suffix): in GitHub go to **Settings → General → Repository name**, set the new name, then update your local remote and resync manifests:

```bash
git remote set-url origin git@github.com:Suraj-H/<new-repo-name>.git
pnpm sync-repo-url
```

Commit the updated `package.json` files. GitHub keeps a redirect from the old URL for a while, but `origin` and published npm `repository` fields should match the canonical name.

## 2. npm trusted publishing

npm trusts the workflow file `ci.yml` of this repository, so no secret can expire or leak. Each package needs this link one time. Run this on your computer, signed in to npm (`npm login`) with write access to `@otp-service`:

```bash
for p in core express fastify nest provider-email-resend provider-sms-twilio redis-store starter testkit; do
  npx -y npm@11.21.3 trust github "@otp-service/$p" --file ci.yml --repo Suraj-H/otp-service-package --allow-publish --yes
  sleep 2 # npm limits the request rate.
done
```

- Keep the exact npm version. With `npm@11`, `npx` can use an older npm from your computer, which does not know `--allow-publish`.
- **Do this just before a release.** npm removes a new link if there is no publish within 2 days.
- npm does not check the names when you save them. A mistake shows only at the publish step.
- If you rename `ci.yml` or the repository, link the packages again.
- After the first release, delete the old `NPM_TOKEN` secret. In the npm settings of each package, select **Require two-factor authentication and disallow tokens**.
- A **new** package must be published by hand one time before you can link it.

See the npm docs: [trusted publishers](https://docs.npmjs.com/trusted-publishers/) and [npm trust](https://docs.npmjs.com/cli/v11/commands/npm-trust/).

**Alternative:** If you cannot use `@otp-service`, rename every package to a scope you already own (for example `@your-npm-username/...`), run `pnpm sync-repo-url` if needed, add a changeset, version, then publish — that is a larger manifest change.

## 3. CI before release

The `release` job starts only when the `lint` and `test` jobs pass on the same commit. `test` includes `verify:publishability`.
`main` has a [ruleset](https://github.com/Suraj-H/otp-service-package/settings/rules): `lint`, `test` and `audit` must pass on the last commit of a pull request, and the branch must be up to date with `main`. Nobody can bypass it.

- The ruleset finds the checks by job name. If you rename one of these jobs in `ci.yml`, change the ruleset too, or no pull request can be merged.
- Do not require `release`. It is skipped on pull requests, and GitHub counts a skipped job as passed.

## 4. Version line: **0.1.0** first

First public line uses semver **0.x** (`0.1.0`): signals “usable on npm” without promising a frozen 1.x API yet. After the first release PR, versions live in each `packages/*/package.json` and changelogs in `packages/*/CHANGELOG.md`.

## 5. Automated release sequence

On every push to **`main`**:

1. After `lint` and `test` pass, the **`release`** job runs `changesets/action`.
2. If there are **pending changeset files**, it opens or updates a PR titled **“chore: version packages”** (versions + `CHANGELOG.md` per package, lockfile updated via `pnpm run ci:version`).
3. **Start its checks:** open the PR and click **Approve workflows to run**. GitHub does not start checks by itself for a PR that the bot opens or updates. Each new push to `main` updates the PR and needs a new click, so do this last.
4. **Merge that PR** when `lint`, `test` and `audit` are green. This publishes to npm.
5. On the next push to **`main`** (the merge commit), if there is nothing left to version but there are **unpublished versions**, the action runs **`pnpm run ci:publish`** (`pnpm build` then `changeset publish`).

If the packages are not linked (section 2), the publish step fails and publishes nothing. Link them before you merge the version PR.

### GitHub: Actions cannot open the version PR

If the `release` job logs show **`GitHub Actions is not permitted to create or approve pull requests`**, the bot can still push branch **`changeset-release/main`**. Merge it into **`main`** manually (or open a PR yourself from that branch). To allow the bot to open PRs later: **Settings → Actions → General → Workflow permissions** → **Read and write**, and ensure your **organization policy** allows it.

### Re-run publish after fixing npm

If the publish failed, fix the npm link, then open the run in **Actions** and choose **Re-run failed jobs**. Versions that are already on npm are skipped.

## 6. Manual escape hatch

```bash
pnpm changeset          # add more changesets anytime
pnpm version-packages   # bump versions locally (then commit)
pnpm build && pnpm publish -r --access public
```

Prefer the automated path so versions and changelogs stay aligned.

## Package READMEs (npmjs.com)

Each publishable package includes a root **`README.md`** (listed in **`files`** with **`dist`**) so the npm page shows install steps, usage, and links. npm renders READMEs as [GitHub Flavored Markdown](https://docs.npmjs.com/about-package-readme-files).

## Root vs packages

The workspace root is **`private: true`** and is not published. Only **`packages/*`** are published; each has **`publishConfig.access: public`**.

## License

Packages are **MIT**. See the root [`LICENSE`](../LICENSE).
