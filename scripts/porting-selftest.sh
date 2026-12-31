#!/usr/bin/env bash
# Offline self-test for the upstream-tracking infra: porting-status.mjs,
# sync-upstream.sh (CI + local modes), and upstream-sync-issue.sh (dry run).
# Builds throwaway git repos under a temp dir; no network or GitHub writes.
#
# Usage: scripts/porting-selftest.sh

# shellcheck disable=SC2016
set -euo pipefail

REPO_ROOT=$(cd "$(dirname "$0")/.." && pwd)
STATUS_JS="$REPO_ROOT/scripts/porting-status.mjs"
ISSUE_SH="$REPO_ROOT/scripts/upstream-sync-issue.sh"
WORK=$(mktemp -d "${TMPDIR:-/tmp}/porting-selftest.XXXXXX")
trap 'rm -rf "$WORK"' EXIT

PASS=0
FAIL=0

ok() {
  PASS=$((PASS + 1))
}

bad() {
  FAIL=$((FAIL + 1))
  printf 'FAIL: %s\n' "$1" >&2
}

assert_eq() { # actual expected desc
  if [ "$1" = "$2" ]; then ok; else bad "$3 (expected '$2', got '$1')"; fi
}

assert_contains() { # file pattern desc
  if grep -qF -- "$2" "$1"; then ok; else bad "$3 (missing '$2' in $1)"; fi
}

assert_not_contains() { # file pattern desc
  if grep -qF -- "$2" "$1"; then bad "$3 (unexpected '$2' in $1)"; else ok; fi
}

assert_file_eq() { # file expected desc
  local actual
  actual=$(cat "$1" 2>/dev/null || true)
  if [ "$actual" = "$2" ]; then ok; else bad "$3 (expected '$2', got '$actual')"; fi
}

json_get() { # file js-expression-on-r
  node -e 'const fs=require("fs");const r=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));const v=eval(process.argv[2]);process.stdout.write(String(v));' "$1" "$2"
}

out_val() { # outfile key
  sed -n "s/^$2=//p" "$1" | head -n 1
}

# --- 1. real ledger validates ------------------------------------------------

cd "$REPO_ROOT"
if node "$STATUS_JS" --validate-ledger > "$WORK/validate.out" 2>&1; then ok; else bad "repo ledger should validate"; fi
assert_contains "$WORK/validate.out" "ledger ok:" "validate-ledger output"

# --- 2. porting-status.mjs on synthetic upstream changes ---------------------

mkdir -p "$WORK/status-repo"
cd "$WORK/status-repo"
git init -q -b main
git config user.name "Test"
git config user.email "test@example.com"
mkdir -p packages/contracts/src packages/shared/src apps/web/src .github/workflows
echo "a1" > packages/contracts/src/a.ts
echo "b1" > packages/shared/src/b.ts
echo "w1" > apps/web/src/w.ts
echo "ci1" > .github/workflows/ci.yml
echo '{"v":1}' > package.json
git add -A
git commit -q -m "base"
A=$(git rev-parse HEAD)

echo "a2" >> packages/contracts/src/a.ts
echo "a-new" > packages/contracts/src/new.ts
echo "b2" >> packages/shared/src/b.ts
echo '{"v":2}' > package.json
git add -A
git commit -q -m "feat: change contract and shared"
B=$(git rev-parse HEAD)

echo "ci2" >> .github/workflows/ci.yml
echo "b3" >> packages/shared/src/b.ts
git add -A
git commit -q -m "ci: change workflow and shared"
C=$(git rev-parse HEAD)

cat > "$WORK/ledger.json" <<'JSON'
{
  "version": 1,
  "entries": [
    { "upstream_path": "packages/contracts", "status": "ported", "blood_path": "blood/packages/contracts", "notes": "ported" },
    { "upstream_path": "packages/shared", "status": "in-progress", "blood_path": "blood/packages/shared", "notes": "wip" },
    { "upstream_path": "apps/web", "status": "unported", "blood_path": null, "notes": "" },
    { "upstream_path": ".github", "status": "out-of-scope", "blood_path": null, "notes": "ci" }
  ]
}
JSON

node "$STATUS_JS" --range "$A..$B" --ledger "$WORK/ledger.json" --ledger-source "test-ledger" --format json --output "$WORK/ab.json"
assert_eq "$(json_get "$WORK/ab.json" "r.summary.drift_count")" "1" "A..B drift count"
assert_eq "$(json_get "$WORK/ab.json" "r.summary.drift_entries.join(',')")" "packages/contracts" "A..B drift entry"
assert_eq "$(json_get "$WORK/ab.json" "r.summary.changed_paths")" "4" "A..B changed path count"
assert_eq "$(json_get "$WORK/ab.json" "r.summary.by_status.ported.files")" "2" "A..B ported files"
assert_eq "$(json_get "$WORK/ab.json" "r.summary.by_status['in-progress'].files")" "1" "A..B in-progress files"
assert_eq "$(json_get "$WORK/ab.json" "r.summary.by_status.unmapped.files")" "1" "A..B unmapped files"
assert_eq "$(json_get "$WORK/ab.json" "r.unmapped[0].path")" "package.json" "A..B unmapped path"
assert_eq "$(json_get "$WORK/ab.json" "r.summary.workflow_files.length")" "0" "A..B workflow files"
assert_eq "$(json_get "$WORK/ab.json" "r.ledger.source")" "test-ledger" "ledger source label"

node "$STATUS_JS" --range "$A..$B" --ledger "$WORK/ledger.json" --format text --output "$WORK/ab.txt"
assert_contains "$WORK/ab.txt" "DRIFT - ported upstream paths changed upstream" "text drift section"
assert_contains "$WORK/ab.txt" "packages/contracts" "text drift entry"
node "$STATUS_JS" --range "$A..$B" --ledger "$WORK/ledger.json" --format markdown --output "$WORK/ab.md"
assert_contains "$WORK/ab.md" "Drift — ported upstream paths changed (needs re-port)" "markdown drift section"
assert_contains "$WORK/ab.md" "blood/packages/contracts" "markdown drift blood path"
node "$STATUS_JS" --range "$A..$B" --ledger "$WORK/ledger.json" --format text --drift-only --output "$WORK/ab-drift.txt"
assert_contains "$WORK/ab-drift.txt" "DRIFT" "drift-only keeps drift"
assert_not_contains "$WORK/ab-drift.txt" "Changed paths by ledger entry" "drift-only hides full table"

set +e
node "$STATUS_JS" --range "$A..$B" --ledger "$WORK/ledger.json" --fail-on-drift > /dev/null 2>&1
RC=$?
set -e
assert_eq "$RC" "3" "fail-on-drift exit code"

node "$STATUS_JS" --range "$A..$C" --ledger "$WORK/ledger.json" --format json --output "$WORK/ac.json"
assert_eq "$(json_get "$WORK/ac.json" "r.summary.workflow_files.join(',')")" ".github/workflows/ci.yml" "A..C workflow file detection"
assert_eq "$(json_get "$WORK/ac.json" "r.summary.by_status['in-progress'].files")" "1" "A..C in-progress files"
assert_eq "$(json_get "$WORK/ac.json" "r.summary.by_status['out-of-scope'].files")" "1" "A..C out-of-scope files"

node "$STATUS_JS" --range "$B..$B" --ledger "$WORK/ledger.json" --format json --output "$WORK/bb.json"
assert_eq "$(json_get "$WORK/bb.json" "r.summary.changed_paths")" "0" "empty range changed paths"
set +e
node "$STATUS_JS" --range "$B..$B" --ledger "$WORK/ledger.json" --fail-on-drift > /dev/null 2>&1
RC=$?
set -e
assert_eq "$RC" "0" "empty range has no drift"

# longest-prefix match: file-level entry overrides the directory entry
cat > "$WORK/ledger-file.json" <<'JSON'
{
  "version": 1,
  "entries": [
    { "upstream_path": "packages/contracts", "status": "ported", "blood_path": "blood/packages/contracts" },
    { "upstream_path": "packages/contracts/src/new.ts", "status": "unported", "blood_path": null }
  ]
}
JSON
node "$STATUS_JS" --range "$A..$B" --ledger "$WORK/ledger-file.json" --format json --output "$WORK/ab-file.json"
assert_eq "$(json_get "$WORK/ab-file.json" "r.entries.find(e=>e.upstream_path==='packages/contracts').file_count")" "1" "dir entry excludes file-level override"
assert_eq "$(json_get "$WORK/ab-file.json" "r.entries.find(e=>e.upstream_path==='packages/contracts/src/new.ts').status")" "unported" "file-level override status"

# invalid ledger is rejected
cat > "$WORK/ledger-bad.json" <<'JSON'
{ "version": 1, "entries": [
  { "upstream_path": "a", "status": "ported" },
  { "upstream_path": "a", "status": "unported" },
  { "upstream_path": "b", "status": "bogus" }
] }
JSON
set +e
node "$STATUS_JS" --validate-ledger --ledger "$WORK/ledger-bad.json" > "$WORK/bad.out" 2>&1
RC=$?
set -e
assert_eq "$RC" "1" "invalid ledger exit code"
assert_contains "$WORK/bad.out" "duplicate upstream_path" "duplicate detection"
assert_contains "$WORK/bad.out" "invalid status" "invalid status detection"

# --- 3. sync-upstream.sh in throwaway origin/upstream repos ------------------

git init -q --bare "$WORK/origin.git"
git init -q --bare "$WORK/upstream.git"
git init -q -b main "$WORK/upstream-src"
cd "$WORK/upstream-src"
git config user.name "Upstream"
git config user.email "upstream@example.com"
mkdir -p packages/contracts/src apps/web/src .github/workflows
echo "a1" > packages/contracts/src/a.ts
echo "wf1" > .github/workflows/ci.yml
echo '{"v":1}' > package.json
git add -A
git commit -q -m "initial upstream"
INITIAL=$(git rev-parse HEAD)
git remote add origin "$WORK/upstream.git"
git push -q origin main
git push -q "$WORK/origin.git" main

git clone -q "$WORK/origin.git" "$WORK/fork"
cd "$WORK/fork"
git config user.name "Fork"
git config user.email "fork@example.com"
mkdir -p scripts porting .github/workflows
cp "$REPO_ROOT/scripts/sync-upstream.sh" "$REPO_ROOT/scripts/porting-status.mjs" "$REPO_ROOT/scripts/upstream-sync-issue.sh" scripts/
cp "$REPO_ROOT/.github/workflows/upstream-sync.yml" .github/workflows/upstream-sync.yml
echo "# PORTING" > PORTING.md
cat > porting/ledger.json <<'JSON'
{
  "version": 1,
  "entries": [
    { "upstream_path": "packages/contracts", "status": "ported", "blood_path": "blood/packages/contracts", "notes": "" },
    { "upstream_path": "apps/web", "status": "unported", "blood_path": null, "notes": "" },
    { "upstream_path": ".github", "status": "out-of-scope", "blood_path": null, "notes": "ci" }
  ]
}
JSON
cat > porting/sync-state.json <<JSON
{
  "version": 1,
  "upstream_repo": "pingdotgg/t3code",
  "upstream_url": "$WORK/upstream.git",
  "upstream_branch": "main",
  "last_synced_sha": "$INITIAL",
  "last_synced_at": "2026-01-01T00:00:00Z",
  "last_sync_method": "initial",
  "workflows_synced_sha": "$INITIAL",
  "history": []
}
JSON
git add -A
git commit -q -m "infra: add porting tooling"
git push -q origin main

run_sync() { # name args...
  local name="$1"
  shift
  : > "$WORK/$name.out"
  set +e
  (
    cd "$WORK/fork"
    GITHUB_OUTPUT="$WORK/$name.out" LEDGER_REF="" UPSTREAM_URL="$WORK/upstream.git" \
      bash scripts/sync-upstream.sh "$@"
  ) > "$WORK/$name.stdout" 2> "$WORK/$name.stderr"
  SYNC_RC=$?
  set -e
}

origin_sha() {
  git -C "$WORK/fork" fetch -q origin main
  git -C "$WORK/fork" rev-parse origin/main
}

upstream_commit() { # message, then mutates files in $WORK/upstream-src
  local msg="$1"
  shift
  (
    cd "$WORK/upstream-src"
    "$@"
    git add -A
    git commit -q -m "$msg"
    git push -q origin main
    git rev-parse HEAD
  )
}

# 3a. non-workflow upstream change: synced, drift flagged, merge + state pushed
U1=$(upstream_commit "feat: contract change" bash -c 'echo "a2" >> packages/contracts/src/a.ts; echo "web" > apps/web/src/w.ts')
run_sync s1 --ci --branch main --ledger porting/ledger.json --report-out "$WORK/s1.md" --report-json "$WORK/s1.json"
assert_eq "$SYNC_RC" "0" "3a exit code"
assert_eq "$(out_val "$WORK/s1.out" status)" "synced" "3a status"
assert_eq "$(out_val "$WORK/s1.out" new_commits)" "1" "3a new commits"
assert_contains "$WORK/s1.md" "Drift — ported upstream paths changed (needs re-port)" "3a drift in report"
assert_contains "$WORK/s1.md" "packages/contracts" "3a drift entry in report"
assert_eq "$(json_get "$WORK/s1.json" "r.summary.drift_count")" "1" "3a report json drift"
assert_eq "$(git -C "$WORK/fork" show origin/main:packages/contracts/src/a.ts | tr -d '\n')" "a1a2" "3a code synced on origin main"
assert_eq "$(git -C "$WORK/fork" show origin/main:porting/sync-state.json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).last_synced_sha))')" "$U1" "3a sync-state updated"
assert_eq "$(git -C "$WORK/fork" show origin/main:porting/sync-state.json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).last_sync_workflow_changes))')" "none" "3a workflow changes none"
assert_eq "$(git -C "$WORK/fork" log -1 --format=%P origin/main~1 | wc -w | tr -d ' ')" "2" "3a merge commit has two parents"
assert_eq "$(git -C "$WORK/fork" rev-parse origin/main~1^2)" "$U1" "3a merge commit second parent is upstream"
if git -C "$WORK/fork" cat-file -e origin/main:.github/workflows/upstream-sync.yml 2>/dev/null; then ok; else bad "3a fork-only workflow preserved"; fi
assert_file_eq <(git -C "$WORK/fork" show origin/main:.github/workflows/ci.yml) "wf1" "3a workflow unchanged"

# 3b. upstream changes a workflow file + code: code synced, workflow held back
U2=$(upstream_commit "ci: workflow change" bash -c 'echo "wf2" > .github/workflows/ci.yml; echo "b" > apps/web/src/b.ts')
run_sync s2 --ci --branch main --ledger porting/ledger.json --report-out "$WORK/s2.md" --report-json "$WORK/s2.json"
assert_eq "$SYNC_RC" "0" "3b exit code"
assert_eq "$(out_val "$WORK/s2.out" status)" "synced-workflows-held" "3b status"
assert_eq "$(out_val "$WORK/s2.out" pending_workflows)" "1" "3b pending workflows output"
assert_contains "$WORK/s2.md" "Workflow changes held back" "3b held-back notice"
assert_contains "$WORK/s2.md" ".github/workflows/ci.yml" "3b pending workflow listed"
assert_eq "$(git -C "$WORK/fork" show origin/main:apps/web/src/b.ts | tr -d '\n')" "b" "3b code synced"
assert_file_eq <(git -C "$WORK/fork" show origin/main:.github/workflows/ci.yml) "wf1" "3b workflow kept at fork version"
assert_eq "$(git -C "$WORK/fork" show origin/main:porting/sync-state.json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);process.stdout.write(j.last_synced_sha+" "+j.workflows_synced_sha+" "+j.last_sync_workflow_changes)})')" "$U2 $INITIAL held-back" "3b sync-state held-back bookkeeping"

# 3c. no new upstream commits: up-to-date, pending workflows still reported
run_sync s3 --ci --branch main --ledger porting/ledger.json --report-out "$WORK/s3.md"
assert_eq "$SYNC_RC" "0" "3c exit code"
assert_eq "$(out_val "$WORK/s3.out" status)" "up-to-date" "3c status"
assert_eq "$(out_val "$WORK/s3.out" pending_workflows)" "1" "3c pending workflows"
assert_contains "$WORK/s3.md" "Pending upstream workflow changes held back" "3c pending notice"
assert_contains "$WORK/s3.md" ".github/workflows/ci.yml" "3c pending file listed"

# 3d. adopt-workflows copies upstream workflow files, keeps fork-only workflows
run_sync s4 --branch main --adopt-workflows --report-out "$WORK/s4.md"
assert_eq "$SYNC_RC" "0" "3d exit code"
assert_eq "$(out_val "$WORK/s4.out" status)" "workflows-adopted" "3d status"
assert_eq "$(out_val "$WORK/s4.out" pending_workflows)" "0" "3d pending workflows cleared"
assert_file_eq <(git -C "$WORK/fork" show origin/main:.github/workflows/ci.yml) "wf2" "3d workflow adopted"
if git -C "$WORK/fork" cat-file -e origin/main:.github/workflows/upstream-sync.yml 2>/dev/null; then ok; else bad "3d fork-only workflow kept"; fi
assert_eq "$(git -C "$WORK/fork" show origin/main:porting/sync-state.json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);process.stdout.write(j.last_synced_sha+" "+j.workflows_synced_sha)})')" "$U2 $U2" "3d workflows baseline updated, last_synced untouched"

# 3e. after adoption, up-to-date reports zero pending workflows
run_sync s5 --ci --branch main --ledger porting/ledger.json --report-out "$WORK/s5.md"
assert_eq "$(out_val "$WORK/s5.out" status)" "up-to-date" "3e status"
assert_eq "$(out_val "$WORK/s5.out" pending_workflows)" "0" "3e pending workflows zero"

# 3f. allow-workflow mode adopts upstream workflow changes in the merge
U3=$(upstream_commit "ci: workflow v3 + code" bash -c 'echo "wf3" > .github/workflows/ci.yml; echo "c" > apps/web/src/c.ts')
: > "$WORK/s6.out"
set +e
(
  cd "$WORK/fork"
  GITHUB_OUTPUT="$WORK/s6.out" LEDGER_REF="" UPSTREAM_URL="$WORK/upstream.git" UPSTREAM_SYNC_ALLOW_WORKFLOW_CHANGES=true \
    bash scripts/sync-upstream.sh --ci --branch main --ledger porting/ledger.json --report-out "$WORK/s6.md"
) > "$WORK/s6.stdout" 2> "$WORK/s6.stderr"
SYNC_RC=$?
set -e
assert_eq "$SYNC_RC" "0" "3f exit code"
assert_eq "$(out_val "$WORK/s6.out" status)" "synced" "3f status"
assert_file_eq <(git -C "$WORK/fork" show origin/main:.github/workflows/ci.yml) "wf3" "3f workflow adopted in merge"
assert_eq "$(git -C "$WORK/fork" show origin/main:porting/sync-state.json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);process.stdout.write(j.last_synced_sha+" "+j.workflows_synced_sha)})')" "$U3 $U3" "3f workflows baseline updated"

# 3g. conflicting non-workflow change: blocked-conflict, nothing pushed
(
  cd "$WORK/fork"
  git checkout -q main
  git pull -q --ff-only origin main
  echo '{"v":"fork"}' > package.json
  git add package.json
  git commit -q -m "fork: edit package.json"
  git push -q origin main
)
PRE_CONFLICT=$(git -C "$WORK/fork" rev-parse HEAD)
U4=$(upstream_commit "chore: conflicting package.json" bash -c 'echo "{\"v\":\"upstream\"}" > package.json')
run_sync s7 --ci --branch main --ledger porting/ledger.json --report-out "$WORK/s7.md"
assert_eq "$SYNC_RC" "0" "3g CI exit code for blocked-conflict"
assert_eq "$(out_val "$WORK/s7.out" status)" "blocked-conflict" "3g status"
assert_contains "$WORK/s7.md" "merge conflict with upstream" "3g report title"
assert_contains "$WORK/s7.md" "package.json" "3g conflict path listed"
assert_eq "$(out_val "$WORK/s7.out" upstream_sha)" "$U4" "3g upstream sha reported"
assert_eq "$(origin_sha)" "$PRE_CONFLICT" "3g origin main unchanged"
assert_eq "$(git -C "$WORK/fork" rev-parse HEAD)" "$PRE_CONFLICT" "3g local main unchanged"
assert_eq "$(git -C "$WORK/fork" show origin/main:porting/sync-state.json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).last_synced_sha))')" "$U3" "3g sync-state unchanged"

# 3h. dry run reports without merging or pushing
run_sync s8 --ci --branch main --ledger porting/ledger.json --dry-run --report-out "$WORK/s8.md"
assert_eq "$SYNC_RC" "0" "3h exit code"
assert_eq "$(out_val "$WORK/s8.out" status)" "dry-run" "3h status"
assert_contains "$WORK/s8.md" "dry run" "3h dry-run report"
assert_eq "$(origin_sha)" "$PRE_CONFLICT" "3h origin main unchanged"

# 3i. push rejected for workflow changes: falls back to blocked-workflow, resets local branch
# Resolve 3g conflict by reverting the fork-side package.json edit, then sync U4 with workflow changes.
(
  cd "$WORK/fork"
  git checkout -q main
  git reset -q --hard origin/main~1
  git push -q --force origin main
)
run_sync s9 --ci --branch main --ledger porting/ledger.json --report-out "$WORK/s9.md"
assert_eq "$(out_val "$WORK/s9.out" status)" "synced" "3i baseline sync after reset"
PRE_HOOK=$(git -C "$WORK/fork" rev-parse HEAD)

cat > "$WORK/origin.git/hooks/pre-receive" <<'HOOK'
#!/usr/bin/env bash
while read -r old new ref; do
  if [ "$old" != "0000000000000000000000000000000000000000" ] && git diff --name-only "$old" "$new" | grep -q '^\.github/workflows/'; then
    echo "refusing to allow a GitHub App to create or update workflow .github/workflows/ci.yml without workflows permission" >&2
    exit 1
  fi
done
exit 0
HOOK
chmod +x "$WORK/origin.git/hooks/pre-receive"
upstream_commit "ci: workflow v4 + code" bash -c 'echo "wf4" > .github/workflows/ci.yml; echo "d" > apps/web/src/d.ts' > /dev/null
: > "$WORK/s10.out"
set +e
(
  cd "$WORK/fork"
  GITHUB_OUTPUT="$WORK/s10.out" LEDGER_REF="" UPSTREAM_URL="$WORK/upstream.git" UPSTREAM_SYNC_ALLOW_WORKFLOW_CHANGES=true \
    bash scripts/sync-upstream.sh --ci --branch main --ledger porting/ledger.json --report-out "$WORK/s10.md"
) > "$WORK/s10.stdout" 2> "$WORK/s10.stderr"
SYNC_RC=$?
set -e
assert_eq "$SYNC_RC" "0" "3i exit code"
assert_eq "$(out_val "$WORK/s10.out" status)" "blocked-workflow" "3i status"
assert_contains "$WORK/s10.md" "token cannot push workflow changes" "3i report title"
assert_eq "$(origin_sha)" "$PRE_HOOK" "3i origin main unchanged"
assert_eq "$(git -C "$WORK/fork" rev-parse HEAD)" "$PRE_HOOK" "3i local main reset to pre-merge head"
rm -f "$WORK/origin.git/hooks/pre-receive"

# 3j. without workflow permission, the same upstream range syncs code and holds workflow back
run_sync s11 --ci --branch main --ledger porting/ledger.json --report-out "$WORK/s11.md"
assert_eq "$(out_val "$WORK/s11.out" status)" "synced-workflows-held" "3j status"
assert_eq "$(git -C "$WORK/fork" show origin/main:apps/web/src/d.ts | tr -d '\n')" "d" "3j code synced"
assert_file_eq <(git -C "$WORK/fork" show origin/main:.github/workflows/ci.yml) "wf3" "3j workflow held back at previous version"

# 3k. local mode exits 1 on blocked-conflict
(
  cd "$WORK/fork"
  git checkout -q main
  git pull -q --ff-only origin main
  echo "local" >> apps/web/src/d.ts
  git add apps/web/src/d.ts
  git commit -q -m "fork: local edit"
  git push -q origin main
)
PRE_LOCAL=$(git -C "$WORK/fork" rev-parse HEAD)
upstream_commit "feat: conflicting d.ts" bash -c 'echo "upstream" >> apps/web/src/d.ts' > /dev/null
run_sync s12 --branch main --ledger porting/ledger.json --report-out "$WORK/s12.md"
assert_eq "$SYNC_RC" "1" "3k local mode exit code on blocked-conflict"
assert_eq "$(out_val "$WORK/s12.out" status)" "blocked-conflict" "3k status"
assert_eq "$(origin_sha)" "$PRE_LOCAL" "3k origin main unchanged"
(
  cd "$WORK/fork"
  git reset -q --hard origin/main
)

# --- 4. upstream-sync-issue.sh dry runs --------------------------------------

: > "$WORK/issue-report.md"
printf '<!-- upstream-sync-issue -->\n<!-- upstream-sync-state: synced -->\n## Upstream sync: `main` synced\n' > "$WORK/issue-report.md"
if bash "$ISSUE_SH" --dry-run --report "$WORK/issue-report.md" --status synced --upstream-sha "$U3" --base-sha "$U2" --new-commits 3 > "$WORK/issue1.out" 2>&1; then ok; else bad "issue dry-run synced should succeed"; fi
assert_contains "$WORK/issue1.out" "would upsert issue" "issue dry-run action"
assert_contains "$WORK/issue1.out" "Upstream sync: main synced to" "issue dry-run title"
assert_contains "$WORK/issue1.out" "<!-- upstream-sync-state: synced -->" "issue dry-run body marker"
if bash "$ISSUE_SH" --dry-run --status up-to-date --upstream-sha "$U3" > "$WORK/issue2.out" 2>&1; then ok; else bad "issue dry-run up-to-date should succeed"; fi
assert_contains "$WORK/issue2.out" "would close an open blocked/error/held-back issue" "issue up-to-date dry-run"
if bash "$ISSUE_SH" --dry-run --report "$WORK/issue-report.md" --status synced-workflows-held --upstream-sha "$U3" --base-sha "$U2" --new-commits 3 --pending-workflows 2 > "$WORK/issue3.out" 2>&1; then ok; else bad "issue dry-run held should succeed"; fi
assert_contains "$WORK/issue3.out" "workflow changes held back" "issue held-back title"

# --- summary -----------------------------------------------------------------

printf 'porting-selftest: %s passed, %s failed\n' "$PASS" "$FAIL"
if [ "$FAIL" -ne 0 ]; then exit 1; fi
