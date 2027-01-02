# Porting t3code to Blood

This repository is a fork of [pingdotgg/t3code](https://github.com/pingdotgg/t3code) where the codebase is ported to the [Blood](https://github.com/anomalyco/blood) language. Upstream ships many times a day, so the port has to track it. This guide covers the branch layout, the upstream sync flow, and the porting ledger.

## Branch layout

| Branch | Purpose | Who writes to it |
| --- | --- | --- |
| `main` | Default branch. Upstream `main` + additive porting infra only: `PORTING.md`, `porting/`, `scripts/sync-upstream.sh`, `scripts/porting-status.mjs`, `scripts/upstream-sync-issue.sh`, `scripts/porting-selftest.sh`, `.github/workflows/upstream-sync.yml`. Never edit upstream-owned files here. | Sync automation + infra PRs |
| `blood` | The Blood port. Cut from `main`; merges `main` regularly to pick up upstream syncs and infra changes. All port work lands here. | Port PRs merged into `blood` |
| `blood/<topic>` | Feature/slice branches cut from `blood`. PR base: `blood`. | Porting work |
| `infra/<topic>` | Changes to the sync/ledger tooling. PR base: `main`. | Infra work |

### Why `main` is "upstream + additive infra", not a pristine mirror

- GitHub only runs `schedule` and `workflow_dispatch` for workflows that exist on the default branch, so `upstream-sync.yml` must live on `main`.
- A pristine mirror would make every sync a pure fast-forward, but there would be nowhere on the default branch for the workflow. Making `blood` the default branch instead would make fork PRs, upstream comparisons, and "sync fork" behave unexpectedly.
- With additive infra, `main` stays trivially mergeable: a sync is a merge of `upstream/main` into `main` (merge commit) plus a `chore(sync)` commit updating `porting/sync-state.json`. Merge conflicts can only come from upstream adding a file at one of our infra paths; the sync issue reports them and they are resolved by hand.

## Keeping up with upstream

**Automatic.** `.github/workflows/upstream-sync.yml` runs every 6 hours (`17 */6 * * *`) and on `workflow_dispatch` (with an optional `dry_run` input). It fetches upstream `main`, merges it into fork `main`, records the synced SHA in `porting/sync-state.json`, and opens or updates the rolling **`upstream-sync` issue** (label `upstream-sync`) with:

- the new upstream commits and changed paths since the last sync,
- each changed path mapped to its `porting/ledger.json` entry and status,
- **drift**: entries marked `ported` whose upstream path changed (needs a re-port),
- any blocked state (merge conflict or workflow-file token restriction) with next steps.

When the fork is back in sync with upstream, blocked/error issues are closed automatically.

**Workflow-file changes and the `GITHUB_TOKEN` restriction.** The default `GITHUB_TOKEN` can never push changes under `.github/workflows/` — neither through `git push` nor through the merge-upstream API, because `workflows` is not a `GITHUB_TOKEN` permission. So in CI:

- Upstream code changes are merged and pushed as usual.
- Fork `.github/workflows/` files are kept as-is (held back); the issue lists the pending upstream workflow files. Adopt them later with `scripts/sync-upstream.sh --adopt-workflows` (a human token with `workflow` scope), or set an optional `UPSTREAM_SYNC_TOKEN` secret so CI adopts workflow changes automatically.
- If a push is still rejected for workflow changes, the sync is aborted, `main` is left untouched, and the issue says `blocked-workflow`.

**Enable the schedule on the fork.** GitHub disables scheduled workflows by default in forks. Once this workflow is on `main`, enable it once:

```sh
gh workflow enable upstream-sync.yml --repo bangedorrunt/t3code
```

(Or Actions tab → Upstream sync → Enable workflow.) The workflow can also be run on demand: `gh workflow run upstream-sync.yml --repo bangedorrunt/t3code`.

**Manual sync** (any time, or when the issue says "blocked"):

```sh
gh auth refresh -s workflow            # once, if needed: pushing workflow files requires workflow scope
scripts/sync-upstream.sh               # fetch upstream, merge into main, update sync-state, push
scripts/sync-upstream.sh --dry-run     # report only: no merge, commit, or push
scripts/sync-upstream.sh --adopt-workflows  # copy upstream .github/workflows onto main (keeps fork-only workflows)
```

**Bring a sync into the port branch:**

```sh
git checkout blood && git merge main
```

## Android out of parity

Android is out of the feature/build parity requirement (Thanh, 2027-01-02): do not gate port work on Android builds, Kotlin/JUnit tests, or Android e2e lanes. Android-specific entries in `parity/ledger.json` are marked `waived` under the `waiver-android-2027-01-02` record, and the Android portion of the `mobile`/`mobile-nitro` surfaces is waived in `parity/ui/waivers.json` (`waiver-android-mobile`, `waiver-android-mobile-nitro`) while the cells stay `unported`. iOS remains in scope for the mobile phase (mobile/mobile-nitro last). Future Android support is to be delivered by native/pure Blood, not by porting the TS/Expo/Kotlin Android implementation.

## Porting ledger

`porting/ledger.json` maps upstream paths (files or directories) to porting status:

- `unported`, `in-progress`, `ported`, `blocked`, `out-of-scope`
- plus `blood_path` (where the port lives on `blood`, or `null`) and `notes`.

The **live ledger lives on `blood`**: a port PR flips its entries to `in-progress`/`ported` (and fills in `blood_path`) in the same PR. The copy on `main` is the seed baseline; the sync workflow reads the live ledger from `blood` through the GitHub API so drift is computed against the real port state.

Check status for a range of upstream commits (on `blood`, or anywhere with a full history):

```sh
node scripts/porting-status.mjs --range <old>..<new>
node scripts/porting-status.mjs --range <old>..<new> --format markdown
node scripts/porting-status.mjs --validate-ledger
```

**Drift** = an entry marked `ported` whose upstream path changed in the range. The sync issue lists drifted entries first; re-port the upstream changes, then keep the ledger current. See [porting/README.md](porting/README.md) for the full ledger reference and tooling options.

## Port PR checklist

- Branch from `blood` (`blood/<topic>`), open the PR against `blood`.
- Reference the ledger entries you touched in the PR body, for example:

  ```text
  Ports: packages/contracts -> ported (blood: blood/packages/contracts)
  Ports: packages/shared -> in-progress (blood: blood/packages/shared)
  ```

- Update `porting/ledger.json` in the same PR (status, `blood_path`, notes) and run `node scripts/porting-status.mjs --validate-ledger`.
- If `main` moved since you branched (check the `upstream-sync` issue), `git merge main` into your branch before merging.
- Keep port code on `blood` / feature branches; never add port code or edit upstream files on `main`.
