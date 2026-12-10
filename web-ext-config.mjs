// Settings for `npx web-ext …` commands run from this folder.
export default {
  ignoreFiles: [
    "store",
    "docs",
    "tests",
    "tools",
    "web-ext-artifacts",
    ".github",
    "README.md",
    "CLAUDE.md",
    "web-ext-config.mjs",
    "package.json",
    "package-lock.json",
  ],
  build: { overwriteDest: true },
};
