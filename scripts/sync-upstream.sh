#!/usr/bin/env bash
# Sync upstream pingdotgg/t3code into the fork's `main` (or --branch), record
# the last-synced SHA in porting/sync-state.json, and report which changed
# upstream paths map to porting/ledger.json entries.
#
# Branch layout (see PORTING.md):
#   main  = upstream/main + additive porting infra (this script, workflow, ledger, docs)
#   blood = port branch; merges main to pick up upstream syncs and infra changes
#
# Run locally (human token with `workflow` scope):
#   scripts/sync-upstream.sh                 # sync main with upstream
#   scripts/sync-upstream.sh --dry-run       # report only, no merge/push
#   scripts/sync-upstream.sh --adopt-workflows  # copy upstream workflow files onto main
#
# Used by .github/workflows/upstream-sync.yml with --ci. With the default
# GITHUB_TOKEN, changes under .github/workflows/ cannot be pushed, so CI mode
# holds workflow files back (keeping the fork's copies) and reports them as
# pending; set the optional UPSTREAM_SYNC_TOKEN secret (workflow scope) to let
# CI adopt upstream workflow changes automatically.
#
# Environment overrides:
#   UPSTREAM_URL (default https://github.com/pingdotgg/t3code.git)
#   UPSTREAM_BRANCH (default main)
#   LEDGER_REF (default blood; branch to read porting/ledger.json from via gh API;
#               empty string disables, --ledger <file> overrides)
#   REPO (owner/name for gh API; default derived from origin remote)
#   UPSTREAM_SYNC_ALLOW_WORKFLOW_CHANGES (true|false; default true locally,
#               false in --ci mode)

# Markdown backticks appear inside single-quoted printf format strings on purpose.
# shellcheck disable=SC2016

set -euo pipefail

DEFAULT_UPSTREAM_URL="https://github.com/pingdotgg/t3code.git"
DEFAULT_UPSTREAM_BRANCH="main"

BRANCH="main"
CI_MODE=false
DRY_RUN=false
NO_PUSH=false
ADOPT_WORKFLOWS=false
REPORT_OUT=""
REPORT_JSON=""
LEDGER_ARG=""
LEDGER_REF="${LEDGER_REF-blood}"
REPO="${REPO:-}"
UPSTREAM_URL="${UPSTREAM_URL:-$DEFAULT_UPSTREAM_URL}"
UPSTREAM_BRANCH="${UPSTREAM_BRANCH:-$DEFAULT_UPSTREAM_BRANCH}"

STATUS=""
LAST_SHA=""
WORKFLOWS_SYNCED_SHA=""
UPSTREAM_SHA=""
NEW_COMMITS=0
CHANGED_COUNT=0
DRIFT_COUNT=0
PENDING_WORKFLOW_COUNT=0
LEDGER_FILE=""
LEDGER_SOURCE=""
TMP_DIR=""

usage() {
  sed -n '2,30p' "$0" | sed 's/^# \{0,1\}//'
}

die() {
  echo "sync-upstream: error: $*" >&2
  exit 1
}

info() {
  echo "sync-upstream: $*" >&2
}

short_sha() {
  printf '%s' "${1:0:7}"
}

# shellcheck disable=SC2329  # invoked via trap
cleanup() {
  if [ -n "$TMP_DIR" ] && [ -d "$TMP_DIR" ]; then rm -rf "$TMP_DIR"; fi
}

while [ $# -gt 0 ]; do
  case "$1" in
    --branch)
      [ $# -ge 2 ] || die "missing value for --branch"
      BRANCH="$2"
      shift 2
      ;;
    --ci)
      CI_MODE=true
      shift
      ;;
    --dry-run)
      DRY_RUN=true
      shift
      ;;
    --no-push)
      NO_PUSH=true
      shift
      ;;
    --adopt-workflows)
      ADOPT_WORKFLOWS=true
      shift
      ;;
    --report-out)
      [ $# -ge 2 ] || die "missing value for --report-out"
      REPORT_OUT="$2"
      shift 2
      ;;
    --report-json)
      [ $# -ge 2 ] || die "missing value for --report-json"
      REPORT_JSON="$2"
      shift 2
      ;;
    --ledger)
      [ $# -ge 2 ] || die "missing value for --ledger"
      LEDGER_ARG="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      die "unknown option: $1 (see --help)"
      ;;
  esac
done

ROOT=$(git rev-parse --show-toplevel 2>/dev/null) || die "not inside a git repository"
cd "$ROOT"

TMP_DIR=$(mktemp -d "${TMPDIR:-/tmp}/sync-upstream.XXXXXX")
trap cleanup EXIT

if [ "$CI_MODE" = true ]; then
  REPORT_OUT="${REPORT_OUT:-${RUNNER_TEMP:-/tmp}/upstream-sync-report.md}"
  REPORT_JSON="${REPORT_JSON:-${RUNNER_TEMP:-/tmp}/upstream-sync-report.json}"
fi

derive_repo() {
  local url repo=""
  url=$(git remote get-url origin 2>/dev/null || true)
  case "$url" in
    https://github.com/*) repo="${url#https://github.com/}" ;;
    http://github.com/*) repo="${url#http://github.com/}" ;;
    git@github.com:*) repo="${url#git@github.com:}" ;;
    ssh://git@github.com/*) repo="${url#ssh://git@github.com/}" ;;
    *) repo="" ;;
  esac
  repo="${repo%.git}"
  case "$repo" in
    */*) printf '%s' "$repo" ;;
    *) printf '' ;;
  esac
}

if [ -z "$REPO" ]; then REPO=$(derive_repo); fi

write_output() {
  if [ -n "${GITHUB_OUTPUT:-}" ]; then
    printf '%s=%s\n' "$1" "$2" >> "$GITHUB_OUTPUT"
  fi
}

ci_warning() {
  if [ "$CI_MODE" = true ]; then printf '::warning::%s\n' "$1"; fi
}

ci_error() {
  if [ "$CI_MODE" = true ]; then printf '::error::%s\n' "$1"; fi
}

publish_report() {
  if [ -n "${REPORT_OUT:-}" ] && [ -s "$TMP_DIR/report.md" ]; then
    mkdir -p "$(dirname "$REPORT_OUT")"
    cp "$TMP_DIR/report.md" "$REPORT_OUT"
  fi
  if [ -n "${REPORT_JSON:-}" ] && [ -s "$TMP_DIR/report.json" ]; then
    mkdir -p "$(dirname "$REPORT_JSON")"
    cp "$TMP_DIR/report.json" "$REPORT_JSON"
  fi
}

finish() {
  local status="$1" code="${2:-0}"
  STATUS="$status"
  publish_report
  write_output status "$status"
  write_output report_file "${REPORT_OUT:-}"
  if [ -s "$TMP_DIR/report.json" ]; then write_output report_json "${REPORT_JSON:-}"; else write_output report_json ""; fi
  write_output base_sha "${LAST_SHA:-}"
  write_output upstream_sha "${UPSTREAM_SHA:-}"
  write_output new_commits "${NEW_COMMITS:-0}"
  write_output pending_workflows "${PENDING_WORKFLOW_COUNT:-0}"
  write_output branch "$BRANCH"
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ] && [ -s "$TMP_DIR/report.md" ]; then
    cat "$TMP_DIR/report.md" >> "$GITHUB_STEP_SUMMARY"
  fi
  if [ "$CI_MODE" != true ]; then
    cat "$TMP_DIR/report.md"
  fi
  exit "$code"
}

# Blocked states keep CI green (the issue is the alert) but fail local runs.
finish_blocked() {
  local status="$1"
  if [ "$CI_MODE" = true ]; then finish "$status" 0; else finish "$status" 1; fi
}

resolve_ledger() {
  if [ -n "$LEDGER_ARG" ]; then
    LEDGER_FILE="$LEDGER_ARG"
    LEDGER_SOURCE="$LEDGER_ARG"
    return 0
  fi
  if [ -n "$LEDGER_REF" ] && [ -n "$REPO" ] && command -v gh >/dev/null 2>&1; then
    if gh api -H "Accept: application/vnd.github.raw" "repos/$REPO/contents/porting/ledger.json?ref=$LEDGER_REF" > "$TMP_DIR/ledger.json" 2> "$TMP_DIR/gh-ledger.err" && [ -s "$TMP_DIR/ledger.json" ]; then
      LEDGER_FILE="$TMP_DIR/ledger.json"
      LEDGER_SOURCE="$LEDGER_REF"
      return 0
    fi
    info "ledger not readable from ref '$LEDGER_REF' via gh api; falling back to the working tree copy"
  fi
  LEDGER_FILE="porting/ledger.json"
  LEDGER_SOURCE="$BRANCH working tree"
  [ -f "$LEDGER_FILE" ] || die "no ledger found at $LEDGER_FILE (and no ledger on ref '$LEDGER_REF')"
}

abort_merge() {
  if [ -f "$(git rev-parse --git-path MERGE_HEAD)" ]; then
    git merge --abort >/dev/null 2>&1 || true
  fi
  if [ -n "${PRE_HEAD:-}" ] && [ "$(git rev-parse HEAD 2>/dev/null || true)" != "$PRE_HEAD" ]; then
    if git merge-base --is-ancestor "$PRE_HEAD" HEAD 2>/dev/null; then
      git reset --hard "$PRE_HEAD" >/dev/null
    fi
  fi
}

# Restore .github/workflows to the exact state of $1 (used to keep workflow
# files unchanged when the token cannot push workflow changes).
restore_workflows() {
  local ref="$1" f
  if git ls-files -- .github/workflows | grep -q .; then
    while IFS= read -r f; do
      [ -n "$f" ] || continue
      if ! git cat-file -e "$ref:$f" 2>/dev/null; then
        git rm -f -q -- "$f"
      fi
    done < <(git ls-files -- .github/workflows)
  fi
  if git ls-tree -r --name-only "$ref" -- .github/workflows | grep -q .; then
    git checkout "$ref" -- .github/workflows
  fi
}

compute_pending_workflows() {
  local pre_head="$1"
  : > "$TMP_DIR/pending_workflows.txt"
  if [ -n "${WORKFLOWS_SYNCED_SHA:-}" ] && git cat-file -e "${WORKFLOWS_SYNCED_SHA}^{commit}" 2>/dev/null; then
    git diff --name-only "$WORKFLOWS_SYNCED_SHA" "$UPSTREAM_SHA" -- .github/workflows > "$TMP_DIR/pending_workflows.txt" || true
  else
    while IFS= read -r p; do
      [ -n "$p" ] || continue
      if git cat-file -e "$UPSTREAM_SHA:$p" 2>/dev/null; then printf '%s\n' "$p"; fi
    done < <(git diff --name-only "$pre_head" "$UPSTREAM_SHA" -- .github/workflows) > "$TMP_DIR/pending_workflows.txt"
  fi
  PENDING_WORKFLOW_COUNT=$(grep -c . "$TMP_DIR/pending_workflows.txt" || true)
}

update_sync_state() { # to_sha method workflow_changes
  local to="$1" method="$2" wf_changes="$3" now
  now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  node - "$STATE_FILE" "$LAST_SHA" "$to" "$now" "$method" "$wf_changes" "$NEW_COMMITS" "$CHANGED_COUNT" "${WORKFLOWS_SYNCED_SHA:-}" "$UPSTREAM_URL" "$UPSTREAM_BRANCH" <<'NODE'
const fs = require("fs");
const [file, from, to, at, method, workflowChanges, commits, changedPaths, workflowsSynced, upstreamUrl, upstreamBranch] = process.argv.slice(2);
let state = {};
try { state = JSON.parse(fs.readFileSync(file, "utf8")); } catch {}
if (!state || typeof state !== "object") state = {};
state.version = 1;
state.upstream_repo = state.upstream_repo || "pingdotgg/t3code";
state.upstream_url = state.upstream_url || upstreamUrl;
state.upstream_branch = state.upstream_branch || upstreamBranch;
state.last_synced_sha = to;
state.last_synced_at = at;
state.last_sync_method = method;
state.last_sync_commits = Number(commits || 0);
state.last_sync_changed_paths = Number(changedPaths || 0);
state.last_sync_workflow_changes = workflowChanges;
if (workflowChanges === "adopted") state.workflows_synced_sha = to;
else if (workflowsSynced) state.workflows_synced_sha = workflowsSynced;
const history = Array.isArray(state.history) ? state.history : [];
history.push({
  from: from || null,
  to,
  at,
  commits: Number(commits || 0),
  changed_paths: Number(changedPaths || 0),
  method,
  workflow_changes: workflowChanges,
});
state.history = history.slice(-20);
fs.writeFileSync(file, JSON.stringify(state, null, 2) + "\n");
NODE
}

update_workflows_synced_sha() { # sha
  node - "$STATE_FILE" "$1" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" <<'NODE'
const fs = require("fs");
const [file, sha, at] = process.argv.slice(2);
const state = JSON.parse(fs.readFileSync(file, "utf8"));
state.workflows_synced_sha = sha;
state.workflows_synced_at = at;
fs.writeFileSync(file, JSON.stringify(state, null, 2) + "\n");
NODE
}

list_pending_workflows_md() {
  while IFS= read -r p; do
    [ -n "$p" ] || continue
    printf -- '- `%s`\n' "$p"
  done < "$TMP_DIR/pending_workflows.txt"
}

# --- preconditions -----------------------------------------------------------

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  die "working tree has uncommitted changes; commit or stash them first"
fi

CURRENT_BRANCH=$(git rev-parse --abbrev-ref HEAD)
if [ "$CURRENT_BRANCH" != "$BRANCH" ]; then
  git checkout "$BRANCH" >/dev/null 2>&1 || die "cannot check out branch '$BRANCH' (currently on '$CURRENT_BRANCH')"
fi

# --- fetch upstream + origin -------------------------------------------------

if ! git remote get-url upstream >/dev/null 2>&1; then
  git remote add upstream "$UPSTREAM_URL"
else
  cur_upstream=$(git remote get-url upstream)
  if [ "$cur_upstream" != "$UPSTREAM_URL" ]; then git remote set-url upstream "$UPSTREAM_URL"; fi
fi
git fetch --no-tags upstream "+refs/heads/$UPSTREAM_BRANCH:refs/remotes/upstream/$UPSTREAM_BRANCH" \
  || die "failed to fetch upstream branch '$UPSTREAM_BRANCH' from $UPSTREAM_URL"
UPSTREAM_SHA=$(git rev-parse "refs/remotes/upstream/$UPSTREAM_BRANCH")

git fetch --no-tags origin "+refs/heads/$BRANCH:refs/remotes/origin/$BRANCH" \
  || die "failed to fetch origin branch '$BRANCH'"
ORIGIN_SHA=$(git rev-parse "refs/remotes/origin/$BRANCH")
HEAD_SHA=$(git rev-parse HEAD)
if [ "$HEAD_SHA" != "$ORIGIN_SHA" ]; then
  if git merge-base --is-ancestor HEAD "$ORIGIN_SHA"; then
    info "fast-forwarding local $BRANCH to origin/$BRANCH ($(short_sha "$ORIGIN_SHA"))"
    git merge --ff-only "$ORIGIN_SHA" >/dev/null || die "could not fast-forward $BRANCH to origin/$BRANCH"
  elif git merge-base --is-ancestor "$ORIGIN_SHA" HEAD; then
    info "local $BRANCH is ahead of origin/$BRANCH; the sync push will fast-forward origin"
  else
    die "local branch $BRANCH has diverged from origin/$BRANCH; reconcile manually"
  fi
fi

# --- read sync state ---------------------------------------------------------

STATE_FILE="porting/sync-state.json"
STATE_MISSING=false
if [ -f "$STATE_FILE" ]; then
  LAST_SHA=$(node -e 'const fs=require("fs");try{const s=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));if(typeof s.last_synced_sha==="string")process.stdout.write(s.last_synced_sha);}catch{}' "$STATE_FILE")
  WORKFLOWS_SYNCED_SHA=$(node -e 'const fs=require("fs");try{const s=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));if(typeof s.workflows_synced_sha==="string")process.stdout.write(s.workflows_synced_sha);}catch{}' "$STATE_FILE")
fi
if [ -z "$LAST_SHA" ]; then
  STATE_MISSING=true
  LAST_SHA=$(git merge-base HEAD "$UPSTREAM_SHA" 2>/dev/null || true)
  [ -n "$LAST_SHA" ] || die "cannot determine last-synced upstream commit (no $STATE_FILE and no merge-base with upstream)"
fi
if [ -z "$WORKFLOWS_SYNCED_SHA" ]; then WORKFLOWS_SYNCED_SHA="$LAST_SHA"; fi
git cat-file -e "${LAST_SHA}^{commit}" 2>/dev/null || die "last-synced commit $LAST_SHA is not in this clone (fetch full history)"
NEW_COMMITS=$(git rev-list --count "$LAST_SHA..$UPSTREAM_SHA")

# --- adopt-workflows mode ----------------------------------------------------

if [ "$ADOPT_WORKFLOWS" = true ]; then
  [ -f "$STATE_FILE" ] || die "--adopt-workflows requires $STATE_FILE"
  PRE_HEAD=$(git rev-parse HEAD)
  compute_pending_workflows "$PRE_HEAD"
  if [ "$PENDING_WORKFLOW_COUNT" -eq 0 ]; then
    {
      printf '<!-- upstream-sync-issue -->\n'
      printf '<!-- upstream-sync-state: up-to-date -->\n'
      printf '## Upstream workflow files already match upstream `%s`\n\n' "$(short_sha "$UPSTREAM_SHA")"
      printf -- '- **Status:** `up-to-date` — no pending workflow changes since `%s`.\n' "$(short_sha "$WORKFLOWS_SYNCED_SHA")"
    } > "$TMP_DIR/report.md"
    finish up-to-date 0
  fi
  if [ "$DRY_RUN" = true ]; then
    {
      printf '<!-- upstream-sync-state: dry-run -->\n'
      printf '## Dry run: would adopt %s upstream workflow file(s)\n\n' "$PENDING_WORKFLOW_COUNT"
      printf 'From upstream `%s` (currently at `%s`):\n\n' "$(short_sha "$UPSTREAM_SHA")" "$(short_sha "$WORKFLOWS_SYNCED_SHA")"
      list_pending_workflows_md
      printf '\nFork-only workflow files are kept.\n'
    } > "$TMP_DIR/report.md"
    finish dry-run 0
  fi
  while IFS= read -r p; do
    [ -n "$p" ] || continue
    if git cat-file -e "$UPSTREAM_SHA:$p" 2>/dev/null; then
      git checkout "$UPSTREAM_SHA" -- "$p"
    else
      git rm -f -q -- "$p" 2>/dev/null || true
    fi
  done < "$TMP_DIR/pending_workflows.txt"
  ADOPTED_LIST=$(git diff --cached --name-only | sort)
  if [ -z "$ADOPTED_LIST" ]; then
    {
      printf '<!-- upstream-sync-issue -->\n'
      printf '<!-- upstream-sync-state: up-to-date -->\n'
      printf '## Upstream workflow files already match upstream `%s`\n' "$(short_sha "$UPSTREAM_SHA")"
    } > "$TMP_DIR/report.md"
    finish up-to-date 0
  fi
  update_workflows_synced_sha "$UPSTREAM_SHA"
  git add "$STATE_FILE"
  git commit -q -m "chore(sync): adopt upstream workflow files from $(short_sha "$UPSTREAM_SHA")"
  ADOPT_COMMIT=$(git rev-parse HEAD)
  if [ "$NO_PUSH" != true ]; then
    set +e
    git push origin "$BRANCH" > "$TMP_DIR/push.out" 2>&1
    PUSH_RC=$?
    set -e
    if [ "$PUSH_RC" -ne 0 ]; then
      PUSH_ERR=$(cat "$TMP_DIR/push.out")
      abort_merge
      {
        printf '<!-- upstream-sync-issue -->\n'
        printf '<!-- upstream-sync-state: blocked-workflow -->\n'
        printf '## Upstream workflow adoption blocked\n\n'
        printf -- '- **Status:** `blocked-workflow` — pushing workflow changes requires a token with `workflow` scope.\n'
        printf -- '- **Fix:** run `gh auth refresh -s workflow`, then `scripts/sync-upstream.sh --adopt-workflows` locally.\n\n'
        printf '```\n%s\n```\n' "$PUSH_ERR"
      } > "$TMP_DIR/report.md"
      finish blocked-workflow 1
    fi
  fi
  {
    printf '<!-- upstream-sync-issue -->\n'
    printf '<!-- upstream-sync-state: workflows-adopted -->\n'
    printf '## Upstream workflow files adopted from `%s`\n\n' "$(short_sha "$UPSTREAM_SHA")"
    printf -- '- **Status:** `workflows-adopted` — `%s` at `%s`.\n' "$BRANCH" "$(short_sha "$ADOPT_COMMIT")"
    printf -- '- **Upstream workflow baseline:** `%s`\n' "$(short_sha "$UPSTREAM_SHA")"
    printf -- '- **Fork-only workflow files kept.**\n\n'
    printf 'Adopted paths:\n\n'
    while IFS= read -r p; do [ -n "$p" ] && printf -- '- `%s`\n' "$p"; done <<< "$ADOPTED_LIST"
  } > "$TMP_DIR/report.md"
  PENDING_WORKFLOW_COUNT=0
  finish workflows-adopted 0
fi

# --- no new upstream commits -------------------------------------------------

if [ "$NEW_COMMITS" -eq 0 ]; then
  compute_pending_workflows "$(git rev-parse HEAD)"
  if [ "$DRY_RUN" != true ] && [ "$STATE_MISSING" = true ] && [ "$NO_PUSH" != true ]; then
    update_sync_state "$UPSTREAM_SHA" "initial" "none"
    git add "$STATE_FILE"
    git commit -q -m "chore(sync): record upstream sync $(short_sha "$UPSTREAM_SHA")"
    git push origin "$BRANCH" >/dev/null || die "failed to push initial sync state to origin/$BRANCH"
    info "initialized $STATE_FILE at $(short_sha "$UPSTREAM_SHA")"
  fi
  if [ "$DRY_RUN" = true ]; then
    {
      printf '<!-- upstream-sync-state: dry-run -->\n'
      printf '## Upstream sync dry run: already up to date\n\n'
      printf -- '- **Fork `%s`:** `%s`\n' "$BRANCH" "$(short_sha "$(git rev-parse HEAD)")"
      printf -- '- **Upstream `%s`:** `%s`\n' "$UPSTREAM_BRANCH" "$(short_sha "$UPSTREAM_SHA")"
      printf -- '- **New upstream commits:** 0\n'
    } > "$TMP_DIR/report.md"
    finish dry-run 0
  fi
  {
    printf '<!-- upstream-sync-issue -->\n'
    printf '<!-- upstream-sync-state: up-to-date -->\n'
    printf '## Upstream sync: up to date\n\n'
    printf -- '- **Status:** `up-to-date` — fork `%s` is at upstream `%s`.\n' "$BRANCH" "$(short_sha "$UPSTREAM_SHA")"
    printf -- '- **Last synced:** `%s` at `%s`\n' "$(short_sha "$LAST_SHA")" "$(node -e 'const fs=require("fs");try{const s=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));if(s.last_synced_at)process.stdout.write(s.last_synced_at);}catch{}' "$STATE_FILE" 2>/dev/null || true)"
    if [ "$PENDING_WORKFLOW_COUNT" -gt 0 ]; then
      printf -- '- **Pending upstream workflow changes held back:** %s file(s) since `%s` — adopt with `scripts/sync-upstream.sh --adopt-workflows` or set `UPSTREAM_SYNC_TOKEN`\n\n' "$PENDING_WORKFLOW_COUNT" "$(short_sha "$WORKFLOWS_SYNCED_SHA")"
      list_pending_workflows_md
    fi
  } > "$TMP_DIR/report.md"
  finish up-to-date 0
fi

# --- report on the pending upstream range ------------------------------------

resolve_ledger
node scripts/porting-status.mjs \
  --from "$LAST_SHA" --to "$UPSTREAM_SHA" \
  --ledger "$LEDGER_FILE" --ledger-source "$LEDGER_SOURCE" \
  --format json --output "$TMP_DIR/report.json"
node scripts/porting-status.mjs \
  --from "$LAST_SHA" --to "$UPSTREAM_SHA" \
  --ledger "$LEDGER_FILE" --ledger-source "$LEDGER_SOURCE" \
  --format markdown --output "$TMP_DIR/changes.md"
node - "$TMP_DIR/report.json" > "$TMP_DIR/meta.env" <<'NODE'
const fs = require("fs");
const r = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const q = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;
console.log(`CHANGED_COUNT=${q(r.summary.changed_paths)}`);
console.log(`DRIFT_COUNT=${q(r.summary.drift_count)}`);
console.log(`WORKFLOW_CHANGED_COUNT=${q(r.workflow_files.length)}`);
NODE
# shellcheck disable=SC1091
. "$TMP_DIR/meta.env"

PRE_HEAD=$(git rev-parse HEAD)
compute_pending_workflows "$PRE_HEAD"

if [ -n "${UPSTREAM_SYNC_ALLOW_WORKFLOW_CHANGES:-}" ]; then
  ALLOW_WORKFLOW="$UPSTREAM_SYNC_ALLOW_WORKFLOW_CHANGES"
elif [ "$CI_MODE" = true ]; then
  ALLOW_WORKFLOW=false
else
  ALLOW_WORKFLOW=true
fi

if [ "$DRY_RUN" = true ]; then
  {
    printf '<!-- upstream-sync-state: dry-run -->\n'
    printf '## Upstream sync dry run: `%s` is %s commit(s) behind upstream `%s`\n\n' "$BRANCH" "$NEW_COMMITS" "$(short_sha "$UPSTREAM_SHA")"
    printf -- '- **Range:** `%s`..`%s`\n' "$(short_sha "$LAST_SHA")" "$(short_sha "$UPSTREAM_SHA")"
    printf -- '- **Changed paths:** %s\n' "$CHANGED_COUNT"
    printf -- '- **Drift:** %s ported entr%s changed upstream\n' "$DRIFT_COUNT" "$([ "$DRIFT_COUNT" = 1 ] && echo y || echo ies)"
    if [ "$PENDING_WORKFLOW_COUNT" -gt 0 ]; then
      printf -- '- **Pending workflow changes:** %s file(s) (would be held back unless `UPSTREAM_SYNC_ALLOW_WORKFLOW_CHANGES=true`)\n' "$PENDING_WORKFLOW_COUNT"
    fi
    printf '\nNothing was merged, committed, or pushed.\n\n'
    cat "$TMP_DIR/changes.md"
  } > "$TMP_DIR/report.md"
  finish dry-run 0
fi

# --- merge upstream ----------------------------------------------------------

MERGE_MSG="chore(sync): merge upstream/$UPSTREAM_BRANCH ($(short_sha "$UPSTREAM_SHA")) into $BRANCH"
set +e
git merge --no-commit --no-ff -m "$MERGE_MSG" "$UPSTREAM_SHA" > "$TMP_DIR/merge.out" 2>&1
MERGE_RC=$?
set -e

if [ "$MERGE_RC" -ne 0 ]; then
  UNMERGED=$(git diff --name-only --diff-filter=U | sort -u || true)
  if [ -z "$UNMERGED" ]; then
    MERGE_ERR=$(cat "$TMP_DIR/merge.out")
    abort_merge
    {
      printf '<!-- upstream-sync-issue -->\n'
      printf '<!-- upstream-sync-state: error -->\n'
      printf '## Upstream sync failed: merge could not start\n\n'
      printf -- '- **Status:** `error` — merging `%s` into `%s` failed before any conflict was recorded.\n' "$(short_sha "$UPSTREAM_SHA")" "$BRANCH"
      printf -- '- **Base:** `%s`; **upstream:** `%s` (%s commits)\n\n' "$(short_sha "$LAST_SHA")" "$(short_sha "$UPSTREAM_SHA")" "$NEW_COMMITS"
      printf '```\n%s\n```\n\n' "$MERGE_ERR"
      cat "$TMP_DIR/changes.md"
    } > "$TMP_DIR/report.md"
    ci_error "upstream merge failed before conflicts: $MERGE_ERR"
    finish error 1
  fi
  NON_WF_UNMERGED=$(printf '%s\n' "$UNMERGED" | grep -v '^\.github/workflows/' || true)
  if [ -n "$NON_WF_UNMERGED" ]; then
    abort_merge
    {
      printf '<!-- upstream-sync-issue -->\n'
      printf '<!-- upstream-sync-state: blocked-conflict -->\n'
      printf '## Upstream sync blocked: merge conflict with upstream\n\n'
      printf -- '- **Status:** `blocked-conflict` — fork `%s` is still at `%s`; upstream is at `%s` (%s new commits).\n' "$BRANCH" "$(short_sha "$PRE_HEAD")" "$(short_sha "$UPSTREAM_SHA")" "$NEW_COMMITS"
      printf -- '- **Conflicting paths:**\n'
      while IFS= read -r p; do [ -n "$p" ] && printf '  - `%s`\n' "$p"; done <<< "$NON_WF_UNMERGED"
      printf '\nResolve locally:\n\n```sh\ngit fetch upstream %s\ngit merge upstream/%s\n# resolve conflicts and commit, then:\nscripts/sync-upstream.sh\n```\n\n' "$UPSTREAM_BRANCH" "$UPSTREAM_BRANCH"
      printf 'Note: upstream changes under `.github/workflows/` are excluded from the conflict list; with a workflow-scoped token they merge normally.\n\n'
      cat "$TMP_DIR/changes.md"
    } > "$TMP_DIR/report.md"
    ci_warning "upstream merge conflict on $(printf '%s' "$NON_WF_UNMERGED" | tr '\n' ' ')"
    finish_blocked blocked-conflict
  fi
  if [ "$ALLOW_WORKFLOW" = true ]; then
    abort_merge
    {
      printf '<!-- upstream-sync-issue -->\n'
      printf '<!-- upstream-sync-state: blocked-conflict -->\n'
      printf '## Upstream sync blocked: workflow file conflict with upstream\n\n'
      printf -- '- **Status:** `blocked-conflict` — fork `%s` is still at `%s`; upstream is at `%s` (%s new commits).\n' "$BRANCH" "$(short_sha "$PRE_HEAD")" "$(short_sha "$UPSTREAM_SHA")" "$NEW_COMMITS"
      printf -- '- **Conflicting paths:**\n'
      while IFS= read -r p; do [ -n "$p" ] && printf '  - `%s`\n' "$p"; done <<< "$UNMERGED"
      printf '\nResolve locally:\n\n```sh\ngit fetch upstream %s\ngit merge upstream/%s\n# resolve conflicts and commit, then:\nscripts/sync-upstream.sh\n```\n\n' "$UPSTREAM_BRANCH" "$UPSTREAM_BRANCH"
      cat "$TMP_DIR/changes.md"
    } > "$TMP_DIR/report.md"
    ci_warning "upstream merge conflict in workflow files: $(printf '%s' "$UNMERGED" | tr '\n' ' ')"
    finish_blocked blocked-conflict
  fi
fi

# --- hold back workflow changes when the token cannot push them --------------

WF_MODE="none"
if [ "$ALLOW_WORKFLOW" != true ]; then
  restore_workflows "$PRE_HEAD"
  WF_DIFF=$(git diff --cached --name-only "$PRE_HEAD" -- .github/workflows || true)
  if [ -n "$WF_DIFF" ]; then
    MERGE_ERR="workflow restore did not converge: $WF_DIFF"
    abort_merge
    {
      printf '<!-- upstream-sync-issue -->\n'
      printf '<!-- upstream-sync-state: error -->\n'
      printf '## Upstream sync failed: could not hold back workflow changes\n\n'
      printf -- '- **Status:** `error` — %s\n\n' "$MERGE_ERR"
      cat "$TMP_DIR/changes.md"
    } > "$TMP_DIR/report.md"
    ci_error "$MERGE_ERR"
    finish error 1
  fi
fi
if [ "$ALLOW_WORKFLOW" = true ]; then
  WF_MODE="adopted"
elif [ "$PENDING_WORKFLOW_COUNT" -gt 0 ]; then
  WF_MODE="held-back"
fi

git commit --no-edit --allow-empty -q || die "failed to commit upstream merge"
MERGE_COMMIT=$(git rev-parse HEAD)
if [ "$(git rev-parse HEAD^2 2>/dev/null || true)" != "$UPSTREAM_SHA" ]; then
  die "merge commit $MERGE_COMMIT does not have upstream $UPSTREAM_SHA as second parent"
fi

METHOD="local"
if [ "$CI_MODE" = true ]; then METHOD="ci"; fi
update_sync_state "$UPSTREAM_SHA" "$METHOD" "$WF_MODE"
git add "$STATE_FILE"
git commit -q -m "chore(sync): record upstream sync $(short_sha "$UPSTREAM_SHA")"
STATE_COMMIT=$(git rev-parse HEAD)

# --- push --------------------------------------------------------------------

if [ "$NO_PUSH" != true ]; then
  set +e
  git push origin "$BRANCH" > "$TMP_DIR/push.out" 2>&1
  PUSH_RC=$?
  set -e
  if [ "$PUSH_RC" -ne 0 ]; then
    PUSH_ERR=$(cat "$TMP_DIR/push.out")
    if printf '%s' "$PUSH_ERR" | grep -qi 'refusing to allow' && printf '%s' "$PUSH_ERR" | grep -qi 'workflow'; then
      abort_merge
      {
        printf '<!-- upstream-sync-issue -->\n'
        printf '<!-- upstream-sync-state: blocked-workflow -->\n'
        printf '## Upstream sync blocked: token cannot push workflow changes\n\n'
        printf -- '- **Status:** `blocked-workflow` — fork `%s` is still at `%s`; upstream is at `%s` (%s new commits).\n' "$BRANCH" "$(short_sha "$PRE_HEAD")" "$(short_sha "$UPSTREAM_SHA")" "$NEW_COMMITS"
        printf -- '- **Reason:** the push touched `.github/workflows/` and the token has no `workflow` scope/permission.\n'
        printf -- '- **Fix:** run `scripts/sync-upstream.sh` locally (with a token that has `workflow` scope), or set the `UPSTREAM_SYNC_TOKEN` secret.\n\n'
        printf '```\n%s\n```\n\n' "$PUSH_ERR"
        cat "$TMP_DIR/changes.md"
      } > "$TMP_DIR/report.md"
      ci_warning "push rejected: token lacks workflow permission; sync left unmerged"
      finish_blocked blocked-workflow
    fi
    abort_merge
    if printf '%s' "$PUSH_ERR" | grep -qiE 'non-fast-forward|fetch first|rejected'; then
      REASON="push to origin/$BRANCH was rejected (origin moved during the run); re-run the sync"
    else
      REASON="push to origin/$BRANCH failed"
    fi
    {
      printf '<!-- upstream-sync-issue -->\n'
      printf '<!-- upstream-sync-state: error -->\n'
      printf '## Upstream sync failed: %s\n\n' "$REASON"
      printf -- '- **Status:** `error` — fork `%s` is still at `%s`; upstream is at `%s` (%s new commits).\n\n' "$BRANCH" "$(short_sha "$PRE_HEAD")" "$(short_sha "$UPSTREAM_SHA")" "$NEW_COMMITS"
      printf '```\n%s\n```\n\n' "$PUSH_ERR"
      cat "$TMP_DIR/changes.md"
    } > "$TMP_DIR/report.md"
    ci_error "$REASON"
    finish error 1
  fi
fi

# --- report ------------------------------------------------------------------

if [ "$WF_MODE" = "held-back" ]; then
  STATUS="synced-workflows-held"
  TITLE="Upstream sync: \`$BRANCH\` synced to \`$(short_sha "$UPSTREAM_SHA")\`; workflow changes held back"
  ci_warning "upstream synced; $PENDING_WORKFLOW_COUNT workflow file(s) held back (token lacks workflow permission)"
else
  STATUS="synced"
  TITLE="Upstream sync: \`$BRANCH\` synced to \`$(short_sha "$UPSTREAM_SHA")\`"
fi

{
  printf '<!-- upstream-sync-issue -->\n'
  printf '<!-- upstream-sync-state: %s -->\n' "$STATUS"
  printf '## %s\n\n' "$TITLE"
  printf -- '- **Status:** `%s` — %s new upstream commit(s), %s changed path(s), %s ported entr%s drifted.\n' "$STATUS" "$NEW_COMMITS" "$CHANGED_COUNT" "$DRIFT_COUNT" "$([ "$DRIFT_COUNT" = 1 ] && echo y || echo ies)"
  printf -- '- **Range:** `%s`..`%s`\n' "$(short_sha "$LAST_SHA")" "$(short_sha "$UPSTREAM_SHA")"
  printf -- '- **Merge commit:** `%s`; **sync state:** `%s`\n' "$(short_sha "$MERGE_COMMIT")" "$(short_sha "$STATE_COMMIT")"
  if [ "$WF_MODE" = "adopted" ]; then
    WF_LABEL="adopted from upstream"
  elif [ "$WF_MODE" = "held-back" ]; then
    WF_LABEL="held back (see below)"
  else
    WF_LABEL="unchanged"
  fi
  printf -- '- **Workflow files:** %s\n' "$WF_LABEL"
  if [ "$WF_MODE" = "held-back" ]; then
    printf '\n> **Workflow changes held back (%s file(s)).** The default `GITHUB_TOKEN` cannot push changes under `.github/workflows/`. Code changes were synced; workflow files on `%s` were kept at their previous version. Adopt them with `scripts/sync-upstream.sh --adopt-workflows` (needs a token with `workflow` scope) or set the `UPSTREAM_SYNC_TOKEN` secret so CI adopts them automatically.\n\n' "$PENDING_WORKFLOW_COUNT" "$BRANCH"
    printf 'Pending upstream workflow changes since `%s`:\n\n' "$(short_sha "$WORKFLOWS_SYNCED_SHA")"
    list_pending_workflows_md
    printf '\n'
  fi
  printf '\n'
  cat "$TMP_DIR/changes.md"
  printf '\n---\n'
  printf '_Sync state recorded in `porting/sync-state.json`. Merge `main` into `blood` to pick up this sync._\n'
} > "$TMP_DIR/report.md"

finish "$STATUS" 0
