// Picks the version the next release gets.
//
//   - If manifest.json's version is above the latest vX.Y.Z tag, use it as is
//     (that's how you bump manually, e.g. to 1.1.0).
//   - Otherwise take the latest tag and add one to the patch (1.0.3 -> 1.0.4).
//
// Usage: node .github/scripts/next-version.mjs [--write]
//   Prints the version. With --write, also stamps it into manifest.json
//   (only in the CI checkout; the release workflow doesn't commit it).
//   In GitHub Actions it also sets the `version` and `latest` step outputs.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";

const parse = (v) => {
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(String(v).trim());
  return m ? [Number(m[1]), Number(m[2] || 0), Number(m[3] || 0)] : null;
};
const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const fmt = (v) => v.join(".");

const manifest = JSON.parse(readFileSync("manifest.json", "utf8"));
const current = parse(manifest.version);
if (!current) throw new Error(`manifest.json version "${manifest.version}" isn't X.Y.Z`);

const tags = execFileSync("git", ["tag", "--list", "v*"], { encoding: "utf8" })
  .split("\n")
  .map(parse)
  .filter(Boolean)
  .sort(cmp);
const latest = tags.at(-1) || null;

const next = !latest || cmp(current, latest) > 0 ? current : [latest[0], latest[1], latest[2] + 1];
const version = fmt(next);

if (process.argv.includes("--write")) {
  manifest.version = version;
  writeFileSync("manifest.json", JSON.stringify(manifest, null, 2) + "\n");
}
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\nlatest=${latest ? fmt(latest) : ""}\n`);
}
console.log(version);
