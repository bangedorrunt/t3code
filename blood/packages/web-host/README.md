# `blood/packages/web-host` — shared web-host helpers

Package `webhost` (`caps: [.Fs]`, `test_caps: [.Fs]`), one `.Git` dependency on
`anomalyco/blood-web` `pkg/web` pinned at `902671ab369fa9dabde4d755c5154a99b82f4a38`.

| Function | Purpose |
| --- | --- |
| `webhost.parse_flag(args, name, fallback)` | `--flag value` parser for server CLI args. |
| `webhost.has_flag(args, name)` | Presence check for boolean flags (`--dev`). |
| `webhost.hex12(h)` | 48-bit lowercase hex contract fingerprint (first 12 hex chars of `h`). |
| `webhost.contract_hash(root_dir, files)` | FNV-1a over the contents of workspace-relative files; missing files hash as empty strings. Used for the island `build_id`, `X-Blood-Contract`, and dev HMR detection. |

Tests: `blood test --engine native` (`host_tests.blood`, 3 tests). Run from `blood/` (the contract
hash test reads `apps/web/contract/api.blood` and `apps/web/ui/app.blood` relative to the workspace
root).
