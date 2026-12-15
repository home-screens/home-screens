#!/usr/bin/env bash
# Wait for a workflow's newest run on main for one commit to finish, and
# succeed only if that run passed. The release gates share it:
#   - release.sh, before it bumps the version: CI and E2E for the commit
#     being released.
#   - the Release workflow, before it publishes: CI for the release commit.
#   - the Nightly workflow, before it builds: CI for main's newest commit.
#
# Usage: require-green-run.sh [--start-if-none] <workflow file> <commit> [minutes]
#
#   --start-if-none  start the workflow on main when the commit has no run.
#                    E2E starts by itself only nightly and for pull requests,
#                    so a commit pushed today may have none.
#   minutes          how long to wait for the run to appear and finish
#                    (default 30). A push's own run can take a while to queue.
#
# The newest run decides, so a red run re-run with `gh run rerun <id> --failed`
# turns green in place. gh finds the repository from the checkout, or from
# GH_REPO in Actions. POLL_SECONDS (default 30) is the wait between looks.
set -euo pipefail

START_IF_NONE=false
if [ "${1:-}" = "--start-if-none" ]; then
  START_IF_NONE=true
  shift
fi
WORKFLOW="${1:-}"
SHA="${2:-}"
MINUTES="${3:-30}"
POLL_SECONDS="${POLL_SECONDS:-30}"
if [ -z "${WORKFLOW}" ] || [ -z "${SHA}" ]; then
  echo "Usage: $0 [--start-if-none] <workflow file> <commit> [minutes]" >&2
  exit 2
fi

fail() {
  if [ "${GITHUB_ACTIONS:-}" = "true" ]; then echo "::error::$1"; else echo "$1" >&2; fi
  exit 1
}

# The newest run as status|conclusion|id|url, or nothing when there is none.
newest_run() {
  gh run list --workflow "${WORKFLOW}" --branch main --commit "${SHA}" --limit 1 \
    --json status,conclusion,databaseId,url \
    --jq '.[0] // empty | "\(.status)|\(.conclusion // "")|\(.databaseId)|\(.url)"'
}

SHORT="${SHA:0:8}"
START=$(date +%s)
DEADLINE=$(( START + MINUTES * 60 ))
STARTED=false
SEEN=""
URL=""
LAST_SAID=0
while :; do
  if RUN="$(newest_run)"; then
    if [ -n "${RUN}" ]; then
      IFS='|' read -r STATUS CONCLUSION ID URL <<< "${RUN}"
      if [ "${STATUS}" = "completed" ]; then
        if [ "${CONCLUSION}" = "success" ]; then
          echo "${WORKFLOW} passed for ${SHORT}: ${URL}"
          exit 0
        fi
        fail "${WORKFLOW} for ${SHORT} ended '${CONCLUSION}', not success: ${URL}
If it was a flaky failure, re-run it with: gh run rerun ${ID} --failed"
      fi
      # Say what it is doing when that changes, and every five minutes, so a
      # long wait does not look stuck.
      NOW=$(date +%s)
      if [ "${STATUS}" != "${SEEN}" ] || [ $(( NOW - LAST_SAID )) -ge 300 ]; then
        echo "${WORKFLOW} for ${SHORT} is ${STATUS} ($(( (NOW - START) / 60 )) min): ${URL}"
        SEEN="${STATUS}"
        LAST_SAID=${NOW}
      fi
    elif ${START_IF_NONE} && ! ${STARTED}; then
      gh workflow run "${WORKFLOW}" --ref main
      echo "${WORKFLOW} had no run for ${SHORT}; started one on main."
      STARTED=true
    fi
  else
    echo "Could not ask GitHub about ${WORKFLOW}; trying again." >&2
  fi
  if [ "$(date +%s)" -ge "${DEADLINE}" ]; then
    fail "Gave up after ${MINUTES} minutes: ${WORKFLOW} for ${SHORT} is ${SEEN:-not started}${URL:+ (${URL})}."
  fi
  sleep "${POLL_SECONDS}"
done
