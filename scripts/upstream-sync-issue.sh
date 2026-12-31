#!/usr/bin/env bash
# Create/update (or resolve/close) the rolling `upstream-sync` issue from an
# upstream-sync report produced by scripts/sync-upstream.sh.
#
# Used by .github/workflows/upstream-sync.yml. One open issue carries the
# `upstream-sync` label and the `<!-- upstream-sync-issue -->` marker; each run
# edits that issue in place instead of opening a new one. Blocked/error issues
# are closed once the fork is back in sync.
#
# Usage:
#   scripts/upstream-sync-issue.sh --report <file> --status <status> [options]
#
# Options (or env):
#   --repo <owner/name>        REPO / GITHUB_REPOSITORY
#   --report <file>            REPORT_FILE (markdown report)
#   --status <status>          STATUS (synced | synced-workflows-held |
#                              blocked-conflict | blocked-workflow | error |
#                              workflows-adopted | up-to-date)
#   --base-sha <sha>           BASE_SHA
#   --upstream-sha <sha>       UPSTREAM_SHA
#   --new-commits <n>          NEW_COMMITS
#   --pending-workflows <n>    PENDING_WORKFLOWS
#   --dry-run                  Print the intended action instead of calling gh

# Markdown backticks appear inside single-quoted printf format strings on purpose.
# shellcheck disable=SC2016

set -euo pipefail

LABEL="upstream-sync"
ISSUE_MARKER='<!-- upstream-sync-issue -->'
BLOCKED_STATE_RE='<!-- upstream-sync-state: (blocked-[a-z]+|error) -->'
HELD_STATE_RE='<!-- upstream-sync-state: synced-workflows-held -->'

REPO="${REPO:-${GITHUB_REPOSITORY:-}}"
REPORT_FILE="${REPORT_FILE:-}"
STATUS="${STATUS:-}"
BASE_SHA="${BASE_SHA:-}"
UPSTREAM_SHA="${UPSTREAM_SHA:-}"
NEW_COMMITS="${NEW_COMMITS:-0}"
PENDING_WORKFLOWS="${PENDING_WORKFLOWS:-0}"
DRY_RUN=false

die() {
  echo "upstream-sync-issue: error: $*" >&2
  exit 1
}

info() {
  echo "upstream-sync-issue: $*" >&2
}

while [ $# -gt 0 ]; do
  case "$1" in
    --repo) [ $# -ge 2 ] || die "missing value for --repo"; REPO="$2"; shift 2 ;;
    --report) [ $# -ge 2 ] || die "missing value for --report"; REPORT_FILE="$2"; shift 2 ;;
    --status) [ $# -ge 2 ] || die "missing value for --status"; STATUS="$2"; shift 2 ;;
    --base-sha) [ $# -ge 2 ] || die "missing value for --base-sha"; BASE_SHA="$2"; shift 2 ;;
    --upstream-sha) [ $# -ge 2 ] || die "missing value for --upstream-sha"; UPSTREAM_SHA="$2"; shift 2 ;;
    --new-commits) [ $# -ge 2 ] || die "missing value for --new-commits"; NEW_COMMITS="$2"; shift 2 ;;
    --pending-workflows) [ $# -ge 2 ] || die "missing value for --pending-workflows"; PENDING_WORKFLOWS="$2"; shift 2 ;;
    --dry-run) DRY_RUN=true; shift ;;
    -h|--help) sed -n '2,26p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "unknown option: $1" ;;
  esac
done

[ -n "$STATUS" ] || die "missing --status"
if [ "$DRY_RUN" != true ]; then
  [ -n "$REPO" ] || die "missing --repo (or GITHUB_REPOSITORY)"
  command -v gh >/dev/null 2>&1 || die "gh CLI is required"
fi

short_sha() {
  printf '%s' "${1:0:7}"
}

TMP_DIR=$(mktemp -d "${TMPDIR:-/tmp}/sync-issue.XXXXXX")
trap 'rm -rf "$TMP_DIR"' EXIT
BODY_FILE="$TMP_DIR/body.md"

find_open_issue() {
  gh issue list --repo "$REPO" --label "$LABEL" --state open --limit 20 --json number,body \
    --jq ".[] | select(.body | contains(\"$ISSUE_MARKER\")) | .number" 2>/dev/null | head -n 1 || true
}

issue_state() {
  local num="$1" body
  body=$(gh issue view "$num" --repo "$REPO" --json body --jq .body)
  if printf '%s' "$body" | grep -qE "$BLOCKED_STATE_RE"; then
    printf 'blocked'
  elif printf '%s' "$body" | grep -qE "$HELD_STATE_RE"; then
    printf 'held'
  else
    printf 'synced'
  fi
}

title_for_status() {
  case "$STATUS" in
    synced) printf 'Upstream sync: main synced to %s (%s commits)' "$(short_sha "$UPSTREAM_SHA")" "$NEW_COMMITS" ;;
    synced-workflows-held) printf 'Upstream sync: main synced to %s; workflow changes held back' "$(short_sha "$UPSTREAM_SHA")" ;;
    blocked-conflict) printf 'Upstream sync blocked: merge conflict with upstream' ;;
    blocked-workflow) printf 'Upstream sync blocked: workflow changes need a workflow-scoped token' ;;
    error) printf 'Upstream sync failed' ;;
    workflows-adopted) printf 'Upstream sync: workflow files adopted from %s' "$(short_sha "$UPSTREAM_SHA")" ;;
    up-to-date) printf 'Upstream sync: up to date at %s' "$(short_sha "$UPSTREAM_SHA")" ;;
    *) printf 'Upstream sync report' ;;
  esac
}

if [ "$STATUS" = "up-to-date" ]; then
  if [ "$DRY_RUN" = true ]; then
    info "dry-run: status=up-to-date; would close an open blocked/error/held-back issue if present"
    exit 0
  fi
  NUM=$(find_open_issue)
  if [ -z "$NUM" ]; then
    info "up-to-date: no open $LABEL issue to resolve"
    exit 0
  fi
  STATE=$(issue_state "$NUM")
  if [ "$STATE" = "blocked" ]; then
    gh issue comment "$NUM" --repo "$REPO" --body "Resolved: fork \`main\` is synced with upstream at \`$UPSTREAM_SHA\`."
    gh issue close "$NUM" --repo "$REPO" --reason completed
    info "up-to-date: closed issue #$NUM (was blocked/error)"
  elif [ "$STATE" = "held" ] && [ "${PENDING_WORKFLOWS:-0}" = "0" ]; then
    gh issue comment "$NUM" --repo "$REPO" --body "Resolved: workflow files are now in sync with upstream (workflow baseline \`$UPSTREAM_SHA\`)."
    gh issue close "$NUM" --repo "$REPO" --reason completed
    info "up-to-date: closed issue #$NUM (held-back workflow changes adopted)"
  else
    info "up-to-date: leaving open issue #$NUM untouched (state=$STATE)"
  fi
  exit 0
fi

[ -n "$REPORT_FILE" ] && [ -s "$REPORT_FILE" ] || die "missing or empty --report file: ${REPORT_FILE:-<none>}"

TITLE=$(title_for_status)
{
  if ! grep -q "$ISSUE_MARKER" "$REPORT_FILE"; then printf '%s\n' "$ISSUE_MARKER"; fi
  cat "$REPORT_FILE"
  printf '\n---\n'
  RUN_URL=""
  if [ -n "${GITHUB_SERVER_URL:-}" ] && [ -n "${GITHUB_REPOSITORY:-}" ] && [ -n "${GITHUB_RUN_ID:-}" ]; then
    RUN_URL="${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}"
  fi
  if [ -n "$RUN_URL" ]; then
    printf '_Updated by [upstream-sync](%s) · state `%s` · `%s` → upstream `%s`_\n' "$RUN_URL" "$STATUS" "$(short_sha "$BASE_SHA")" "$(short_sha "$UPSTREAM_SHA")"
  else
    printf '_State `%s` · `%s` → upstream `%s`_\n' "$STATUS" "$(short_sha "$BASE_SHA")" "$(short_sha "$UPSTREAM_SHA")"
  fi
} > "$BODY_FILE"

if [ "$DRY_RUN" = true ]; then
  printf 'dry-run: would upsert issue with label "%s"\n' "$LABEL"
  printf 'title: %s\n' "$TITLE"
  printf '%s\n' '--- body ---'
  cat "$BODY_FILE"
  exit 0
fi

gh label create "$LABEL" --repo "$REPO" --color 1D76DB --description "Automated upstream sync report" --force >/dev/null 2>&1 || true

NUM=$(find_open_issue)
if [ -n "$NUM" ]; then
  gh issue edit "$NUM" --repo "$REPO" --title "$TITLE" --body-file "$BODY_FILE" >/dev/null
  URL=$(gh issue view "$NUM" --repo "$REPO" --json url --jq .url)
  info "updated issue #$NUM: $URL"
else
  URL=$(gh issue create --repo "$REPO" --title "$TITLE" --body-file "$BODY_FILE" --label "$LABEL")
  info "created issue: $URL"
fi
