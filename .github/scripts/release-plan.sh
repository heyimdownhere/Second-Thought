#!/usr/bin/env bash
# Decides what the Release workflow should do for the current commit.
#
# Prints (and appends to $GITHUB_OUTPUT when that is set):
#   mode=release   the add-on changed since the latest vX.Y.Z tag:
#                  do a full release (version, tag, GitHub Release, store)
#   mode=store     nothing new, but the latest release never reached the
#                  store (that step failed, or the run was cut short):
#                  resubmit only that version to the store
#   mode=none      nothing to do
#   tag=vX.Y.Z     the latest release tag (when there is one)
#
# "Reached the store" means the release has an `amo-submitted.txt` asset,
# which the workflow uploads right after a successful submission. Releases
# made before that marker existed get one on their first retry (the store
# answers "already exists", which counts as submitted).
#
# Environment:
#   AMO_JWT_ISSUER, AMO_JWT_SECRET  the store retry only runs if both are set
#   GH_REPO                         owner/name, for the marker lookup
#   GH_TOKEN                        for `gh api`
set -euo pipefail

ADDON_PATHS=(manifest.json background.js content options icons)
MARKER=amo-submitted.txt

emit() {
  echo "$1"
  if [ -n "${GITHUB_OUTPUT:-}" ]; then echo "$1" >> "$GITHUB_OUTPUT"; fi
}

latest=$(git tag --list 'v*' --sort=-v:refname | head -1)

if [ -z "$latest" ]; then
  echo "No release tags yet; releasing."
  emit "mode=release"
  exit 0
fi
emit "tag=$latest"

if ! git diff --quiet "$latest" HEAD -- "${ADDON_PATHS[@]}"; then
  echo "Add-on changed since $latest:"
  git diff --stat "$latest" HEAD -- "${ADDON_PATHS[@]}"
  emit "mode=release"
  exit 0
fi

if [ -z "${AMO_JWT_ISSUER:-}" ] || [ -z "${AMO_JWT_SECRET:-}" ]; then
  echo "::notice::The add-on hasn't changed since $latest; nothing to release."
  emit "mode=none"
  exit 0
fi

# Nothing new to release. Did the latest release reach the store?
if ! has_marker=$(gh api "repos/${GH_REPO}/releases/tags/${latest}" \
    --jq "[.assets[].name] | index(\"${MARKER}\") != null" 2>/dev/null); then
  echo "::warning::Couldn't read the $latest release to check its store submission; skipping."
  emit "mode=none"
  exit 0
fi

if [ "$has_marker" = "true" ]; then
  echo "::notice::The add-on hasn't changed since $latest and it's already in the store; nothing to release."
  emit "mode=none"
else
  echo "::notice::$latest has no store submission on record; retrying just the store upload."
  emit "mode=store"
fi
