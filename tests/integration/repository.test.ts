import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import vitestConfig from "../../vitest.config.js";

const root = path.resolve(import.meta.dirname, "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

interface Manifest {
  bugs: { url: string };
  dependencies?: Record<string, string>;
  homepage: string;
  name: string;
  repository: { url: string };
}

const manifests = readdirSync(path.join(root, "packages"), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => ({ dir: `packages/${entry.name}`, ...(JSON.parse(read(`packages/${entry.name}/package.json`)) as Manifest) }));

/** Each rule was broken once in this repository. The tests check all files, not examples. */
describe("repository rules", () => {
  it.each(manifests)("$name resolves to its source in tests and type checks", ({ dir, name }) => {
    // Without this, tests use dist, which is missing in CI or old on your computer.
    const source = `${dir}/src/index.ts`;
    const { compilerOptions } = JSON.parse(read("tsconfig.base.json")) as {
      compilerOptions: { paths: Record<string, string[]> };
    };

    expect(vitestConfig.resolve?.alias).toHaveProperty([name], path.join(root, source));
    expect(compilerOptions.paths[name]).toEqual([source]);
  });

  it.each(manifests)("$name points to the same GitHub repository as the root package", ({ bugs, dir, homepage, repository }) => {
    const main = JSON.parse(read("package.json")) as Manifest;
    const url = main.repository.url.replace(/^git\+|\.git$/g, "");

    expect({ bugs, homepage, repository }).toEqual({
      bugs: main.bugs,
      homepage: `${url}/tree/main/${dir}#readme`,
      repository: main.repository
    });
    for (const [link] of read(`${dir}/README.md`).matchAll(/https:\/\/github\.com\/Suraj-H\/[\w-]+/g)) {
      expect(link).toBe(url);
    }
  });

  it.each(manifests)("$name has no third-party runtime dependency", ({ dependencies = {} }) => {
    // So an advisory about someone else's package can never reach the users through ours.
    expect(Object.keys(dependencies).filter((name) => !name.startsWith("@otp-service/"))).toEqual([]);
  });

  it("has no broken relative links in its Markdown files", () => {
    const files = execFileSync("git", ["ls-files", "*.md"], { cwd: root, encoding: "utf8" })
      .split("\n")
      .filter((file) => file !== "" && existsSync(path.join(root, file)));
    const broken = files.flatMap((file) =>
      [...read(file).matchAll(/\]\((?!https?:|mailto:|#)([^)#\s]+)/g)]
        .map(([, target = ""]) => target)
        .filter((target) => !existsSync(path.resolve(root, path.dirname(file), target)))
        .map((target) => `${file} -> ${target}`)
    );

    expect(files.length).toBeGreaterThan(10);
    expect(broken).toEqual([]);
  });

  it("sets the pnpm version only in package.json", () => {
    // pnpm/action-setup stops with an error when a workflow sets a version too.
    for (const workflow of readdirSync(path.join(root, ".github/workflows"))) {
      expect(read(`.github/workflows/${workflow}`)).not.toMatch(/pnpm\/action-setup@\S+\s+with:\s+version:/);
    }
  });
});
