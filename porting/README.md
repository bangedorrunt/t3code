# Porting ledger and upstream-tracking tooling

This directory holds the machine-readable state for the t3code → Blood port. See [../PORTING.md](../PORTING.md) for the branch layout and sync flow.

## Files

| File | Purpose |
| --- | --- |
| `ledger.json` | Upstream path → porting status. The live ledger is maintained on the `blood` branch; the copy on `main` is the seed baseline. |
| `sync-state.json` | Written by the sync script/workflow on `main`: last upstream SHA merged into `main`, workflow-file baseline, and recent sync history. |

## `ledger.json` format

```json
{
  "version": 1,
  "updated_at": "2026-12-31",
  "notes": "free-form",
  "entries": [
    {
      "upstream_path": "packages/contracts",
      "status": "ported",
      "blood_path": "blood/packages/contracts",
      "notes": "Ported in blood#12; pure Effect schemas."
    }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `upstream_path` | Upstream path, repo-relative, no leading/trailing slash. A directory entry matches everything under it; a file entry matches that exact file. The **longest matching** entry wins, so `packages/contracts/src/new.ts` overrides `packages/contracts`. |
| `status` | One of `unported`, `in-progress`, `ported`, `blocked`, `out-of-scope`. |
| `blood_path` | Repo-relative path on the `blood` branch where the port lives (convention chosen by the port, e.g. `blood/packages/contracts`), or `null` when there is nothing to point at yet. Required in practice for `ported` entries (`--validate-ledger` warns when it is missing). |
| `notes` | Free-form context: PR links, blockers, scope decisions, re-port reminders. |

### Status definitions

- **unported** — not started.
- **in-progress** — port underway on `blood`; upstream changes in this range are reported as "in progress — watch for scope drift" (not drift, but worth a look before finishing).
- **ported** — ported on `blood`. Upstream changes to this path are **drift**: the port needs a re-port.
- **blocked** — cannot proceed (missing dependency, upstream decision, etc.); explain in `notes`.
- **out-of-scope** — intentionally not ported (e.g. repo automation). Changes are reported for visibility only.

### Updating the ledger

1. Edit `porting/ledger.json` on your port branch (branches off `blood`), in the same PR as the port work.
2. Set `status`, `blood_path`, and `notes` for each upstream path you touched. Add new entries (file-level or package-level) when you split a package into finer pieces; remove or rename stale ones.
3. Validate: `node scripts/porting-status.mjs --validate-ledger`.
4. Reference the entries in the PR body so reviewers can match code to ledger:

   ```text
   Ports: packages/contracts -> ported (blood: blood/packages/contracts)
   Ports: packages/shared -> in-progress (blood: blood/packages/shared)
   ```

`porting/ledger.json` on `main` is only the seed; the sync workflow reads the live ledger from `blood` (via the GitHub API) so drift reflects the real port state. If `blood` has no ledger yet, the workflow falls back to `main`'s copy.

## `scripts/porting-status.mjs`

Maps the upstream paths changed in a git range to ledger entries and reports status + drift. Needs only `git` and Node 18+.

```sh
node scripts/porting-status.mjs --range <old>..<new>             # text report
node scripts/porting-status.mjs --range <old>..<new> --format markdown
node scripts/porting-status.mjs --from <sha> --to upstream/main --format json --output report.json
node scripts/porting-status.mjs --range <old>..<new> --drift-only
node scripts/porting-status.mjs --range <old>..<new> --fail-on-drift   # exit 3 when ported entries drifted
node scripts/porting-status.mjs --validate-ledger
```

Defaults: `--to` is `upstream/main` if present (else `origin/main`, else `HEAD`); `--from` is `last_synced_sha` from `porting/sync-state.json` (else `merge-base`). Run `--help` for all options (`--max-files`, `--max-total-files`, `--max-commits` cap long reports; JSON output is always complete).

Report sections:

- **Summary** — entries and files changed per status, drift count.
- **Drift** — `ported` entries with changed upstream paths (needs re-port), with `blood_path` and changed files.
- **In progress** — `in-progress` entries changed upstream.
- **Changed paths by ledger entry** — every touched entry, plus unmapped paths (no ledger entry; root-level files such as `package.json` and `pnpm-lock.yaml` are unmapped until given an entry).
- **Workflow files changed** — paths under `.github/workflows/` (relevant to the token restriction below).

## `scripts/sync-upstream.sh`

Syncs upstream into the fork's `main` (or `--branch <name>`), records the result in `porting/sync-state.json`, and prints the report.

| Mode | Behavior |
| --- | --- |
| default (local) | Fetch upstream + origin, fast-forward local branch to origin, merge upstream, update `sync-state.json`, push `main`, print report. Expects a human token with `workflow` scope so workflow-file changes merge normally. |
| `--dry-run` | Fetch and report only; no merge, commit, or push. |
| `--adopt-workflows` | Copy upstream's `.github/workflows/` files onto `main` (keeping fork-only workflow files), update `workflows_synced_sha`, commit and push. Needs `workflow` scope. |
| `--ci` | Used by `.github/workflows/upstream-sync.yml`. Writes outputs to `$GITHUB_OUTPUT` (`status`, `report_file`, `report_json`, `base_sha`, `upstream_sha`, `new_commits`, `pending_workflows`, `branch`). Blocked states exit 0 so the issue step runs; unexpected errors exit 1. |
| `--no-push` | Commit locally but skip `git push` (testing). |
| `--ledger <file>` | Use a specific ledger file instead of resolving `LEDGER_REF` via the GitHub API. |

Environment overrides: `UPSTREAM_URL` (default `https://github.com/pingdotgg/t3code.git`), `UPSTREAM_BRANCH` (default `main`), `LEDGER_REF` (default `blood`; branch to read `porting/ledger.json` from via `gh api`; empty disables), `REPO` (`owner/name`, default derived from `origin`), `UPSTREAM_SYNC_ALLOW_WORKFLOW_CHANGES` (`true`/`false`; default `true` locally, `false` in `--ci`).

### Statuses

| Status | Meaning | What to do |
| --- | --- | --- |
| `synced` | Upstream merged and pushed; workflows adopted (or none changed). | `git checkout blood && git merge main`; re-port any drift listed in the issue. |
| `synced-workflows-held` | Code merged and pushed; upstream `.github/workflows/` changes held back because the token lacks workflow permission. | Run `scripts/sync-upstream.sh --adopt-workflows` locally, or set `UPSTREAM_SYNC_TOKEN` (below). |
| `blocked-conflict` | Merge conflict on a non-workflow path (or a workflow conflict when workflow changes are allowed). `main` is untouched. | Resolve locally: `git fetch upstream main && git merge upstream/main`, resolve, then `scripts/sync-upstream.sh`. |
| `blocked-workflow` | Push rejected because it contained workflow changes. `main` is untouched. | Run `scripts/sync-upstream.sh` locally with `workflow` scope, or set `UPSTREAM_SYNC_TOKEN`. |
| `up-to-date` | No new upstream commits. | Nothing (closes a stale blocked issue; reports any still-pending held-back workflow files). |
| `workflows-adopted` | `--adopt-workflows` copied upstream workflow files onto `main`. | Nothing. |
| `error` | Unexpected failure (fetch/push/merge error); `main` untouched where possible. | Read the issue/report; re-run. |

### `sync-state.json` format

```json
{
  "version": 1,
  "upstream_repo": "pingdotgg/t3code",
  "upstream_url": "https://github.com/pingdotgg/t3code.git",
  "upstream_branch": "main",
  "last_synced_sha": "bb2a0d176651450cb4569048c93c1e684ff8ac47",
  "last_synced_at": "2026-12-31T03:37:23Z",
  "last_sync_method": "ci",
  "last_sync_commits": 42,
  "last_sync_changed_paths": 137,
  "last_sync_workflow_changes": "held-back",
  "workflows_synced_sha": "bb2a0d176651450cb4569048c93c1e684ff8ac47",
  "history": [
    { "from": "...", "to": "...", "at": "...", "commits": 42, "changed_paths": 137, "method": "ci", "workflow_changes": "held-back" }
  ]
}
```

- `last_synced_sha` — last upstream commit merged into `main` (the base for the next "what changed upstream" report).
- `workflows_synced_sha` — upstream commit whose `.github/workflows/` files are currently adopted on `main`. The diff from this SHA to upstream head is the "pending workflow changes" list shown in the issue and in `up-to-date` reports. Updated when workflows are adopted (allowed-token merge or `--adopt-workflows`).
- `history` — last 20 syncs.

## `.github/workflows/upstream-sync.yml`

Runs on `schedule` (`17 */6 * * *`) and `workflow_dispatch` (`dry_run` input). Steps: checkout `main` (full history), run `scripts/sync-upstream.sh --ci`, upsert/close the rolling `upstream-sync` issue via `scripts/upstream-sync-issue.sh`, upload the markdown + JSON report as the `upstream-sync-report` artifact, and write the report to the run summary.

Permissions: the workflow requests `contents: write` and `issues: write` explicitly (the repository default is read-only). One rolling issue (label `upstream-sync`, marker `<!-- upstream-sync-issue -->`) is edited in place on each sync; `up-to-date` runs close a blocked/error issue (and a held-back issue once workflows are adopted).

### The `GITHUB_TOKEN` workflow-file restriction

GitHub refuses to let a GitHub App token (including `GITHUB_TOKEN`) create or update files under `.github/workflows/`; `workflows` is not a `GITHUB_TOKEN` permission, and the merge-upstream API enforces the same rule. So CI mode:

1. If upstream's pending range touches `.github/workflows/` and no workflow-capable token is configured, the merge still happens for everything else, then `.github/workflows/` is restored to `main`'s previous state before committing. The merge commit therefore contains no workflow-file changes and the push is accepted. The held-back files are listed in the issue as pending.
2. If a push is nonetheless rejected with the workflow-permission error, the script resets `main` to its pre-merge commit and reports `blocked-workflow`.

**Optional `UPSTREAM_SYNC_TOKEN` secret.** Add a repository secret on the fork with a token that can write workflows: a fine-grained PAT with *Contents: read/write* and *Workflows: read/write*, or a GitHub App installation token with the same permissions. When present, the workflow checks it out and sets `UPSTREAM_SYNC_ALLOW_WORKFLOW_CHANGES=true`, so upstream workflow changes are merged like any other file (and `workflows_synced_sha` advances automatically). Note that pushes made with a PAT do trigger other workflows on `main` (upstream's CI workflows may run on the fork); `GITHUB_TOKEN` pushes do not.

**Fork setup.** Scheduled workflows are disabled by default in forks. After this workflow lands on `main`, enable it once with `gh workflow enable upstream-sync.yml --repo bangedorrunt/t3code`. The fork's Issues feature must stay enabled (it is) for the `upstream-sync` issue to work.

## Self-test

`scripts/porting-selftest.sh` builds throwaway git repos (a synthetic upstream, fork, and bare origin) and checks ledger validation, range mapping, drift, workflow detection, CI/local sync modes, held-back workflows, workflow adoption, conflict handling, the push-rejection fallback, and the issue script's dry runs. No network or GitHub writes:

```sh
scripts/porting-selftest.sh
```
