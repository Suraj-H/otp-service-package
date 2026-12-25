# Package Template Conventions

All runtime packages in this repository should inherit the same baseline conventions so that package creation stays mechanical and reviewable.

## README (npm)

Each published package should include a root **`README.md`** so [npmjs.com](https://www.npmjs.com/) can render install steps, minimal usage, peer dependencies, and links to the monorepo docs ([npm README guidance](https://docs.npmjs.com/about-package-readme-files)). List **`README.md`** in **`files`** next to **`dist`**.

## Recommended Layout

```text
packages/<package-name>/
  README.md
  package.json
  tsconfig.json
  tsconfig.build.json
  src/
    index.ts
  test/
    <package-name>.test.ts
```

## `package.json` Template

Published packages must include `repository`, `bugs`, and `homepage` (copy shape from an existing `packages/*` manifest and point at the real GitHub URL).

```json
{
  "name": "@otp-service/<package-name>",
  "version": "0.0.0",
  "type": "module",
  "description": "<short package description>",
  "license": "MIT",
  "sideEffects": false,
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "import": "./dist/index.js"
    }
  },
  "files": [
    "dist",
    "README.md"
  ],
  "engines": {
    "node": ">=22.0.0"
  },
  "publishConfig": {
    "access": "public"
  },
  "scripts": {
    "build": "tsc -b --force tsconfig.build.json",
    "clean": "rm -rf dist",
    "lint": "eslint src test --ext .ts",
    "test": "vitest run",
    "typecheck": "tsc -p tsconfig.json --noEmit"
  }
}
```

## `tsconfig.json` Template

```json
{
  "extends": "../../tsconfig.package.json",
  "include": ["src/**/*.ts"],
  "exclude": ["dist", "test"]
}
```

## `tsconfig.build.json` Template

List each `@otp-service/*` dependency under `references`, so that it is built first.

```json
{
  "extends": "../../tooling/tsconfig.build.json",
  "references": [{ "path": "../core/tsconfig.build.json" }]
}
```

## Package Rules

- Keep `src/index.ts` as the only public entrypoint unless a spec-approved multi-entry package is needed.
- Prefer named exports over default exports.
- Do not expose framework-specific or provider-specific types from `core`.
- Package tests belong in `test/` and should exercise public APIs, not internal files.
- Every package must support `build`, `lint`, `test`, and `typecheck` scripts.
- Every package must declare a non-empty `description`, the shared Node engine policy, and `publishConfig.access`.
- Internal package dependencies may use the workspace protocol in source, but publishability checks must validate packed artifacts rather than relying on workspace-only resolution.
