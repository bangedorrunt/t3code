# ACP replay fixtures

`simple.ndjson`, `multi_turn.ndjson`, `turn_interrupt.ndjson` and `acp_elicitation.ndjson` are
verbatim copies of the recorded provider transcripts under
`apps/server/testkit/fixtures/<scenario>/registry_transcript.ndjson` (provider `acpRegistry`,
protocol `acp.ndjson-jsonrpc`, version 1).

The remaining transcripts (`permission`, `terminal_fs_mcp`, `auth_required`, `load_session`,
`config_options`, `session_methods`, `v2_simple`) are hand-authored protocol-semantic fixtures
for the Blood slice-2 runtime surfaces that the recorded set does not cover (permission/fs/mcp/
terminal client requests, auth-required retry, session/load replay gate, startup metadata
buffering + config options/modes, session lifecycle methods, and ACP v2 negotiation/prompt idle).

`acp-replay-agent.mjs` is a plain-JS port of `apps/server/scripts/acp-replay-agent.ts` used as
the fake ACP agent by `provider_acp.acp_session_runtime_tests` and the replay driver.
