#!/usr/bin/env bash
set -euo pipefail

# Release a new version: bumps package.json, generates release notes,
# commits, tags, and pushes. Refuses unless GitHub's CI and E2E runs passed
# for the commit being released.
#
# Usage:
#   ./scripts/release.sh patch       # 0.3.0 → 0.3.1
#   ./scripts/release.sh minor       # 0.3.0 → 0.4.0
#   ./scripts/release.sh major       # 0.3.0 → 1.0.0
#   ./scripts/release.sh prepatch    # 0.3.0 → 0.3.1-rc.0
#   ./scripts/release.sh preminor    # 0.3.0 → 0.4.0-rc.0
#   ./scripts/release.sh premajor    # 0.3.0 → 1.0.0-rc.0
#   ./scripts/release.sh prerelease  # 0.4.0-rc.0 → 0.4.0-rc.1
#   ./scripts/release.sh --beta preminor   # 0.3.0 → 0.4.0-beta.0 (the Beta update choice)
#   ./scripts/release.sh --beta prerelease # 0.4.0-beta.0 → 0.4.0-beta.1
#   ./scripts/release.sh prerelease  # 0.4.0-beta.1 → 0.4.0-rc.0 (beta graduates to a candidate)
#   ./scripts/release.sh --no-push minor  # commit + tag, but don't push
#
# Prerelease ids are what the app's update channels key on: -beta.N is
# offered to the Beta choice, -rc.N to Early access, and a bare version to
# everyone. Nightlies (-dev.YYYYMMDD) come from CI, never from here.

NO_PUSH=false
ASSUME_YES=false
PREID="rc"
BUMP=""

for arg in "$@"; do
  case "$arg" in
    --no-push) NO_PUSH=true ;;
    --yes|-y) ASSUME_YES=true ;;
    --beta) PREID="beta" ;;
    *) BUMP="$arg" ;;
  esac
done

if [[ -z "$BUMP" || ! "$BUMP" =~ ^(patch|minor|major|prepatch|preminor|premajor|prerelease)$ ]]; then
  echo "Usage: $0 [--no-push] [--yes] <patch|minor|major|prepatch|preminor|premajor|prerelease>"
  exit 1
fi

# Pre-release bumps carry the channel id (e.g., 0.4.0-rc.0 or 0.4.0-beta.0)
PRE_ARGS=()
if [[ "$BUMP" == pre* ]]; then
  PRE_ARGS=(--preid "$PREID")
elif [[ "$PREID" != "rc" ]]; then
  echo "Error: --beta only applies to a pre* bump."
  exit 1
fi

# Ensure working tree is clean
if ! git diff --quiet || ! git diff --cached --quiet; then
  echo "Error: uncommitted changes. Commit or stash first."
  exit 1
fi

BRANCH=$(git rev-parse --abbrev-ref HEAD)
if [ "$BRANCH" != "main" ]; then
  echo "Error: releases are cut from main (this is '$BRANCH'). CI and E2E vouch only for commits on main."
  exit 1
fi

if ! command -v gh &>/dev/null || ! gh auth status &>/dev/null; then
  echo "Error: the GitHub CLI (gh) must be installed and signed in. The release is checked against GitHub's CI and E2E runs."
  exit 1
fi

# GitHub's runs are the gate, not a local copy of them: Linux with the Node in
# .node-version, three time zones, the shell tests, the secret scan, the
# website build and the wall in Chromium 85 run only there. So the commit
# being released must be on GitHub with green CI and E2E. E2E starts by itself
# only nightly and for pull requests, so a commit pushed since the last
# nightly gets a run started here. The release commit on top changes only the
# version and the notes, and the Release workflow waits for its own CI run
# before it publishes anything.
git fetch --quiet origin main
SHA=$(git rev-parse HEAD)
if [ "$SHA" != "$(git rev-parse origin/main)" ]; then
  echo "Error: HEAD is not what origin/main has. Push (or pull) first, so CI and E2E run on what is being released."
  exit 1
fi

echo "Checking CI and E2E on GitHub for ${SHA:0:8}..."
# Each check runs in its own subshell that exits with the check's status, not
# sed's: macOS bash 3.2 forgets a background pipeline's pipefail status once the
# job is reaped, and `wait` on the bare pipeline then reports sed's 0.
# A script's background jobs ignore Ctrl-C, so the trap takes them down too.
trap 'kill 0' INT
FAILED=""
( bash scripts/dev/require-green-run.sh ci.yml "$SHA" 30 2>&1 | sed 's/^/  [ci] /'; exit "${PIPESTATUS[0]}" ) &  PID_CI=$!
( bash scripts/dev/require-green-run.sh --start-if-none e2e.yml "$SHA" 60 2>&1 | sed 's/^/  [e2e] /'; exit "${PIPESTATUS[0]}" ) &  PID_E2E=$!
wait $PID_CI  || FAILED="$FAILED CI"
wait $PID_E2E || FAILED="$FAILED E2E"
trap - INT

if [[ -n "$FAILED" ]]; then
  FAILED="${FAILED# }"
  echo "Not released: ${FAILED// / and } did not pass for ${SHA:0:8}. The lines above say why."
  exit 1
fi
echo "All checks passed."

# Bump version in package.json without committing or tagging
npm version "$BUMP" --no-git-tag-version ${PRE_ARGS[@]+"${PRE_ARGS[@]}"}
NEXT_VERSION=$(node -p "require('./package.json').version")

echo "Preparing release v${NEXT_VERSION}..."

# Generate release notes via Claude CLI
# gh is allowed for two read-only lookups: the merged pull requests in the
# range and the GitHub login behind a commit, so contributors get tagged.
NOTES_FILE="RELEASE_NOTES/v${NEXT_VERSION}.md"
if command -v claude &>/dev/null; then
  echo "Generating release notes..."
  mkdir -p RELEASE_NOTES
  echo "/release-notes ${NEXT_VERSION}" \
    | claude -p --allowedTools 'Bash(git:*) Bash(gh pr list:*) Bash(gh api repos/home-screens/home-screens/commits/:*) Read Write' \
    || echo "Warning: release notes generation failed, continuing without them"
else
  echo "Skipping release notes (claude CLI not installed)"
fi

# Stamp what this release needs and what it can read at the top of the
# notes, as HTML comments the release page never shows. Devices read them
# from the GitHub release body (see src/lib/update-policy.ts). A release
# without notes gets a notes file holding only the markers, so the stamp
# never depends on the notes generator having run.
MARKERS="$(npx tsx scripts/dev/print-release-markers.ts)" || {
  echo "Error: could not compute the release markers" >&2
  exit 1
}
mkdir -p RELEASE_NOTES
if [ -f "$NOTES_FILE" ] && grep -q 'home-screens-schema:' "$NOTES_FILE"; then
  echo "Release notes already carry the markers; leaving them as they are."
else
  { printf '%s\n\n' "$MARKERS"; [ -f "$NOTES_FILE" ] && cat "$NOTES_FILE"; } > "${NOTES_FILE}.tmp"
  mv "${NOTES_FILE}.tmp" "$NOTES_FILE"
fi

# Pause for the human to review (and optionally edit) the release notes
# before we commit, tag, and push.
if ! $ASSUME_YES; then
  echo ""
  if [ -f "$NOTES_FILE" ]; then
    echo "Release notes written to: $NOTES_FILE"
    echo "Review/edit the file now, then continue."
  else
    echo "No release notes file found at $NOTES_FILE."
    echo "You can still continue without notes, or abort to investigate."
  fi
  echo ""
  printf "Proceed with commit, tag%s? [y/N] " "$($NO_PUSH && echo "" || echo ", and push")"
  REPLY=""
  # Read from the terminal so a piped stdin (e.g. CI) doesn't auto-answer.
  if [ -t 0 ]; then
    read -r REPLY
  else
    read -r REPLY </dev/tty || REPLY=""
  fi
  case "$REPLY" in
    y|Y|yes|YES) ;;
    *)
      echo "Aborted. Version bump left in package.json; release notes (if any) left at $NOTES_FILE."
      echo "To undo the version bump: git checkout -- package.json package-lock.json"
      exit 1
      ;;
  esac
fi

# Stage version bump and release notes
git add package.json
[ -f package-lock.json ] && git add package-lock.json
[ -d RELEASE_NOTES ] && git add RELEASE_NOTES/

# Commit and tag
git commit -m "release v${NEXT_VERSION}"
git tag -a "v${NEXT_VERSION}" -m "release v${NEXT_VERSION}"

TAG="v${NEXT_VERSION}"

if $NO_PUSH; then
  echo ""
  echo "Created ${TAG} (not pushed)."
  echo "  Inspect:  git log --oneline -1 && cat RELEASE_NOTES/${TAG}.md"
  echo "  Push:     git push origin ${BRANCH} --follow-tags"
  echo "  Undo:     git tag -d ${TAG} && git reset --soft HEAD~1"
else
  git push origin "${BRANCH}" --follow-tags
  echo ""
  if [[ "$BUMP" == pre* ]]; then
    echo "Pre-released ${TAG}."
    echo "  Visible to devices on the pre-release update channel."
    echo "  Bump RC:      $0 prerelease"
    echo "  Promote:      $0 minor  (or patch/major)"
  else
    echo "Released ${TAG}."
    echo ""
    echo "  Devices on the stable update channel will see this release in the"
    echo "  editor's Updates page once the release commit's CI run passes and"
    echo "  GitHub Actions publishes the tarball (about a quarter of an hour)."
    echo "  Upgrade from there."
    echo ""
    echo "  For a workstation/dev SSH push (not the production path):"
    echo "    ./scripts/deploy.sh"
  fi
fi
