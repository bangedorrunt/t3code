# Local patches for pinned `blood-web`

`blood-web-dev.patch` — decision (a) for C0 slice 1: keep the dev-loop changes as a local patch
file applied to a pinned checkout instead of opening an upstream PR (no upstream PR without user
approval).

## What it changes (against `9c1cdb0d2d75698029ccb1a8493283bfba56f726`)

- `pkg/web/dev`: `Config.contract_files: Vec<str>` (workspace-relative source files folded into the
  HMR contract hash) replaces the hardcoded `examples/fullstack-todo/contract/{todos,api}.blood`
  paths; the dev WASM route becomes generic `/__bw_dev/wasm` (was `/__bw_dev/todo.wasm`).
- `examples/fullstack-todo/dev/main.blood`: passes its two contract files.
- `examples/t3web-dev/{main.blood,package.blood}` + workspace member: HMR supervisor entrypoint for
  the external `blood/` workspace (`t3web.wasm.bw_call` / `t3web.server.main`, watching
  `apps/web/{contract,ui,server,public}`, `contract_files` = the five web source files).

## Usage

```sh
# from blood/
node tools/apply-blood-web-patch.mjs     # clone/checkout pin into blood/.blood-web + apply (idempotent)
apps/web/scripts/dev.sh --port 8545      # build patched supervisor + run HMR dev loop
```

Verified with the patch (TCOD-10): WASM swap ~0.4 s with state preserved (`SNAPSHOT`/`RESTORE`,
no page reload), CSS swap (`/assets/app.css?v=N`, computed `--accent`), server child swap (SSR
greeting updates through the stable supervisor port).

## Re-pinning blood-web

1. Bump `rev` in every `.Git` dep under `blood/` and run `blood pkg lock`.
2. Rebase this patch onto the new pin (regenerate with `git diff` from a patched checkout), run
   `blood/tools/apply-blood-web-patch.mjs --dir <fresh>` and re-run `apps/web/scripts/dev.sh` +
   the HMR check.
