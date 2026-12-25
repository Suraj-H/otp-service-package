import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Fails if this change adds a known high or critical vulnerability. Problems that the base already
// has do not count, so a new advisory cannot block an unrelated pull request.
// Usage: node scripts/audit-changes.mjs <base commit>
const base = process.argv[2];
if (!base) {
  throw new Error("Usage: node scripts/audit-changes.mjs <base commit>");
}

const before = audit(base);
const added = [...audit("HEAD")].filter(([key]) => !before.has(key));

for (const [, { advisory, version }] of added) {
  console.error(`${advisory.severity}: ${advisory.module_name}@${version} - ${advisory.title}\n  ${advisory.url}`);
}
console.log(`New high or critical vulnerabilities: ${added.length}. Already in the base: ${before.size}.`);
process.exitCode = added.length === 0 ? 0 : 1;

/** Returns the high and critical findings for the lockfile of a commit, one for each package version. */
function audit(commit) {
  const dir = mkdtempSync(path.join(tmpdir(), "audit-"));
  for (const file of ["package.json", "pnpm-lock.yaml"]) {
    writeFileSync(path.join(dir, file), execFileSync("git", ["show", `${commit}:${file}`]));
  }

  // pnpm exits with 1 when it finds something, so only the output shows if the audit itself worked.
  const { stderr, stdout } = spawnSync("pnpm", ["audit", "--json"], { cwd: dir, encoding: "utf8", maxBuffer: 2 ** 28 });
  const advisories = parse(stdout)?.advisories;
  if (!advisories) {
    throw new Error(`pnpm audit failed for ${commit}:\n${stdout}${stderr}`);
  }

  return new Map(
    Object.values(advisories)
      .filter(({ severity }) => severity === "high" || severity === "critical")
      .flatMap((advisory) =>
        advisory.findings.map(({ version }) => [
          `${advisory.github_advisory_id} ${advisory.module_name}@${version}`,
          { advisory, version }
        ])
      )
  );
}

function parse(json) {
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
}
