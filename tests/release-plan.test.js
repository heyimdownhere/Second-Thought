// Tests for .github/scripts/release-plan.sh, the decision at the top of the
// Release workflow: full release, store-only retry, or nothing. It runs the
// real script in a throwaway git repo, with a fake `gh` standing in for the
// GitHub API. Run with `npm test`.
const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const SCRIPT = path.resolve(__dirname, "../.github/scripts/release-plan.sh");
let failures = 0;
const ok = (cond, name) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}`);
  if (!cond) failures++;
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "release-plan-"));
const binDir = path.join(tmp, "bin");
fs.mkdirSync(binDir);
// Fake gh: prints "true"/"false" for the marker lookup, or fails, per env.
fs.writeFileSync(
  path.join(binDir, "gh"),
  `#!/usr/bin/env bash
if [ -n "$FAKE_GH_FAIL" ]; then echo "HTTP 404" >&2; exit 1; fi
case ",$FAKE_GH_ASSETS," in *,amo-submitted.txt,*) echo true;; *) echo false;; esac
`,
  { mode: 0o755 }
);

const git = (cwd, ...args) =>
  spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t",
    },
  });

function repo({ tagged = true } = {}) {
  const dir = fs.mkdtempSync(path.join(tmp, "repo-"));
  git(dir, "init", "-q", "-b", "main");
  fs.writeFileSync(path.join(dir, "manifest.json"), '{"version":"1.0.0"}\n');
  fs.writeFileSync(path.join(dir, "background.js"), "// v1\n");
  fs.writeFileSync(path.join(dir, "README.md"), "docs\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "one");
  if (tagged) git(dir, "tag", "v1.0.0");
  return dir;
}

function plan(dir, env = {}) {
  const r = spawnSync("bash", [SCRIPT], {
    cwd: dir,
    encoding: "utf8",
    env: {
      PATH: `${binDir}:${process.env.PATH}`,
      GH_REPO: "o/r",
      AMO_JWT_ISSUER: "i",
      AMO_JWT_SECRET: "s",
      ...env,
    },
  });
  const out = {};
  for (const line of r.stdout.split("\n")) {
    const m = /^(mode|tag)=(.*)$/.exec(line);
    if (m) out[m[1]] = m[2];
  }
  return { ...out, status: r.status, text: r.stdout + r.stderr };
}

const edit = (dir, file, text) => {
  fs.writeFileSync(path.join(dir, file), text);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "change " + file);
};

console.log("# release plan");

{
  const d = repo({ tagged: false });
  ok(plan(d).mode === "release", "no release tags yet: release");
}
{
  const d = repo();
  edit(d, "background.js", "// v2\n");
  const p = plan(d);
  ok(p.mode === "release" && p.tag === "v1.0.0", "add-on changed since the tag: full release");
  edit(d, "README.md", "more docs\n");
  ok(plan(d, { FAKE_GH_ASSETS: "amo-submitted.txt" }).mode === "release", "add-on still differs after a docs-only commit: release");
}
{
  const d = repo();
  edit(d, "README.md", "more docs\n");
  ok(plan(d, { FAKE_GH_ASSETS: "second_thought-1.0.0.zip,amo-submitted.txt" }).mode === "none",
    "docs-only change, latest release already in the store: nothing to do");
  const retry = plan(d, { FAKE_GH_ASSETS: "second_thought-1.0.0.zip" });
  ok(retry.mode === "store" && retry.tag === "v1.0.0", "docs-only change, no store marker: retry just the store upload");
  ok(plan(d, { FAKE_GH_ASSETS: "", AMO_JWT_ISSUER: "" }).mode === "none", "no store keys: never retries the store");
  ok(plan(d, { AMO_JWT_SECRET: "" }).mode === "none", "only one store key: never retries the store");
  const noRelease = plan(d, { FAKE_GH_FAIL: "1" });
  ok(noRelease.mode === "none" && noRelease.status === 0, "can't read the release: skip instead of failing or resubmitting");
}
{
  const d = repo();
  ok(plan(d, { FAKE_GH_ASSETS: "" }).mode === "store", "re-running on the released commit itself: retry the store upload");
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
process.exit(failures ? 1 : 0);
