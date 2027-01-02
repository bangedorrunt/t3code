# Self-hosted T3 Connect deployment (relay + directory)

This directory holds deploy manifests and the operations guide for the self-hosted T3 Connect
control plane:

- **`p2p-relay`** — WebSocket signaling + STUN/TURN relay from `anomalyco/blood-p2p`
  (pinned rev `86eaf73502f3d351ded9b5ffea060f25c247b1b5`).
- **`t3 directory serve`** — the T3 Connect directory HTTP service backed by a durable SQLite
  store (`statev2.sqlite`), with `t3 directory prune` / `t3 directory stats` for operations.

No hosted account, billing, or telemetry service is involved; the host and clients only need the
relay URL and directory URL. Keys-only identity: the p2p Ed25519 peer key is the proof key.

```mermaid
flowchart LR
  Host["t3 connect serve (host)"] -- "wss://relay.example.com/ws" --> Relay["p2p-relay (signaling + TURN)"]
  Device["t3 pair join / desktop / web client"] -- "wss://relay.example.com/ws" --> Relay
  Host -- "HTTPS register/heartbeat/unlink" --> Dir["t3 directory serve (SQLite)"]
  Device -. "HTTPS lookup" .-> Dir
  Host <-- "direct UDP after ICE upgrade (fallback: relay)" --> Device
```

## Components, ports, and storage

| Component | Binary | Default listen | State | Health |
| --- | --- | --- | --- | --- |
| Relay | `p2p-relay` (`blood build p2p_relay_srv.main --release -o .build/p2p-relay`) | `HTTP_LISTEN_ADDR=127.0.0.1:8080`, TURN UDP `3478`, relay range `49152-65535` | stateless | `GET /health` on the HTTP listener (returns `ok`) |
| Directory | `t3` (`blood build connect.cli.main --release -o .build/t3`) | `t3 directory serve --listen 127.0.0.1:8787 --db /var/lib/t3-connect/statev2.sqlite` | SQLite file (durable) | `GET /health` → `{"ok":true,"service":"t3-connect-directory","store":"sql"}` |

The directory serves these routes (same contract as the in-memory slice-1 directory):

- `GET /health`
- `POST /v1/environments/register` — registers/refreshes an environment; `409 peer_mismatch` if a
  live environment id belongs to another peer key.
- `POST /v1/environments/heartbeat` — refreshes TTL/seq; `404 not_found` for unknown/expired.
- `POST /v1/environments/unlink` — removes the environment (idempotent `removed:false`).
- `GET /v1/environments[?online=1&peerKey=...]` — list (expired rows swept first).
- `GET /v1/environments/{id}` — lookup (`404` when absent/expired).

Directory state lives in the shared `statev2.sqlite` database (persistence schema plus
connect-owned tables `connect_schema_migrations`, `connect_environments`, `connect_kv`,
`connect_revoked_peers`, `connect_session_tokens`, `connect_directory_stats`). The same file can
hold the server/desktop auth stores (`auth_pairing_links`, `auth_sessions`,
`auth_connect_devices`); keep it on persistent storage and back it up.

## Build

Use Blood 0.0.30 (the workspace pins it in `blood/package.lock`).

```sh
# From a checkout of blood-p2p at rev 86eaf73502f3d351ded9b5ffea060f25c247b1b5:
blood build p2p_relay_srv.main --release -o .build/p2p-relay

# From the t3code `blood/` workspace root:
blood build connect.cli.main --release -o .build/t3
```

Install the binaries as `/usr/local/bin/p2p-relay` and `/usr/local/bin/t3`.

## systemd installation (recommended)

```sh
sudo useradd --system --home-dir /nonexistent --shell /usr/sbin/nologin t3connect
sudo install -d -o t3connect -g t3connect /etc/t3-connect /var/lib/t3-connect
sudo install -m 0755 .build/p2p-relay /usr/local/bin/p2p-relay
sudo install -m 0755 .build/t3 /usr/local/bin/t3

sudo cp packages/connect/deploy/relay/p2p-relay.env.example /etc/t3-connect/relay.env
sudo cp packages/connect/deploy/directory/t3-directory.env.example /etc/t3-connect/directory.env
sudo chown root:t3connect /etc/t3-connect/*.env
sudo chmod 0640 /etc/t3-connect/*.env
# Edit both env files: set INFERNO_PUBLIC_IP and the TURN secrets in relay.env.

sudo cp packages/connect/deploy/relay/p2p-relay.service /etc/systemd/system/
sudo cp packages/connect/deploy/directory/t3-directory.service /etc/systemd/system/
sudo cp packages/connect/deploy/directory/t3-directory-prune.service /etc/systemd/system/
sudo cp packages/connect/deploy/directory/t3-directory-prune.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now p2p-relay.service t3-directory.service t3-directory-prune.timer
```

The units run as `t3connect` with `ProtectSystem=strict`, `NoNewPrivileges=true`, and only the
directory gets write access to `/var/lib/t3-connect`. The relay unit grants
`CAP_NET_BIND_SERVICE` in case you bind it to ports below 1024. The directory unit sends SIGTERM
on stop; `t3 directory serve` closes the listener cleanly and exits.

`t3-directory-prune.timer` runs `t3 directory prune --db "$T3_CONNECT_DB" --retention 7d` daily
(removes expired environments immediately and expired pairing links/sessions/token rows older than
the retention window).

## Docker Compose

```sh
docker compose -f packages/connect/deploy/docker-compose.yml \
  --env-file /etc/t3-connect/relay.env up -d --build
```

`deploy/docker-compose.yml` builds `t3-connect-relay` and `t3-connect-directory` images from the
prebuilt binaries (`--build-arg P2P_RELAY_BIN=...`, `T3_BIN=...`; adjust the relative `args` paths
or place the binaries next to the Dockerfiles). The directory volume `directory-data` persists
`statev2.sqlite`. Run pruning with:

```sh
docker compose -f packages/connect/deploy/docker-compose.yml run --rm directory-prune
```

Publish the directory port only on loopback (`127.0.0.1:8787:8787`) and terminate TLS at the
edge. The relay needs its HTTP signaling port plus the UDP TURN port and relay range published.

## TLS edge (Caddy or nginx)

Clients should use `wss://` for the relay and `https://` for the directory in production. The
relay WebSocket path is `/ws`; the directory is plain HTTP on loopback behind the proxy.

Caddy:

```caddyfile
relay.example.com {
    reverse_proxy 127.0.0.1:8080
}

connect.example.com {
    reverse_proxy 127.0.0.1:8787
}
```

nginx:

```nginx
server {
    listen 443 ssl http2;
    server_name relay.example.com;
    # ssl_certificate / ssl_certificate_key ...
    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 3600s;
    }
}

server {
    listen 443 ssl http2;
    server_name connect.example.com;
    # ssl_certificate / ssl_certificate_key ...
    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_read_timeout 30s;
    }
}
```

TURN/STUN is UDP and does not go through the TLS proxy: open `3478/udp` and the configured
`TURN_PORT_MIN..TURN_PORT_MAX` range in the firewall/host security group, and set
`INFERNO_PUBLIC_IP` to the public address.

The directory endpoints are unauthenticated JSON over HTTP (peer keys are asserted in the
payload, not signed); do not expose the directory directly to the internet without the TLS proxy
and request rate limiting. The relay's `/health` is unauthenticated as well.

## Host and client configuration

Host (`t3 connect serve`) and clients (`t3 pair join`, desktop/web clients) use:

| Variable / flag | Example | Meaning |
| --- | --- | --- |
| `T3_CONNECT_RELAY_URLS` / `--relay` | `wss://relay.example.com/ws` | Comma-separated relay WebSocket URLs |
| `T3_CONNECT_DIRECTORY_URL` / `--directory` | `https://connect.example.com` | Directory base URL |
| `T3_CONNECT_STUN_ADDR` / `--stun` | `relay.example.com:3478` | Optional STUN server for srflx candidates |
| `T3_CONNECT_DB` / `--db` | `/var/lib/t3-connect/statev2.sqlite` | Shared SQLite database path |
| `T3_CONNECT_STORE` | `sql` / `file` / `auto` | SQL backend (default `auto`: SQL with file fallback; `file` forces JSON files) |
| `T3_CONNECT_HOME` / `--home` | `/var/lib/t3connect` | Per-identity home (`identity.seed`; non-default `--home` maps the DB to `<home>/statev2.sqlite`) |
| `T3_CONNECT_ENVIRONMENT_ID` / `--env-id` | `env_...` | Environment registration id |
| `T3_CONNECT_LABEL` / `--label` | `my-laptop` | Environment label |
| `T3_CONNECT_HEARTBEAT_MS` / `T3_CONNECT_REGISTRATION_TTL_MS` | `15000` / `45000` | Heartbeat and registration TTL |
| `T3_CONNECT_REQUIRE_APPROVAL` | `1` | Default approval requirement |

`pair join` enables UDP direct upgrade by default; pass `--no-udp` to force relay-only (useful
behind restrictive firewalls or for debugging). The host already enables UDP unless started with
`connect serve --no-udp`.

## Shared state and SQL auth

The CLI, host runtime, directory, and server/desktop auth stores share one SQLite file:

- Default connect home `~/.t3code/connect` maps to `~/.t3code/userdata/statev2.sqlite`;
  `T3CODE_HOME` maps to `$T3CODE_HOME/userdata/statev2.sqlite`; an explicit `--home`/`T3_CONNECT_HOME`
  that is not the default suffix maps to `<home>/statev2.sqlite` (isolates test/alternate
  identities); `T3_CONNECT_DB` overrides all of these.
- `connect.sql_auth` / `connect.auth_sql` read and write the persistence auth stores
  (`auth_pairing_links`, `auth_sessions`, `auth_connect_devices`), plus `connect_revoked_peers`,
  `connect_session_tokens` (SHA-256 token hashes only; raw session tokens are returned once to the
  device), and `connect_kv` (CLI state/device session/repair).
- The CLI persists `pair create/approve/revoke/list/status/logout`, `connect serve`, and the
  device session through `connect.store.*`; separate OS processes observe each other's changes
  immediately. The host runtime (`db_path` set) reloads the authority every 250 ms and closes
  connections whose session or peer was revoked externally (emits `ExternalRevoke`).
- `t3 connect logout` revokes all devices/sessions/links and marks the identity unlinked in the
  store; `t3 connect unlink` removes only the directory registration and closes active
  connections.

## Health checks, restarts, and upgrades

- Directory liveness: `curl -fsS https://connect.example.com/health` (or
  `curl -fsS http://127.0.0.1:8787/health` on the host).
- Relay liveness: `curl -fsS http://127.0.0.1:8080/health`.
- Directory stats: `t3 directory stats --db /var/lib/t3-connect/statev2.sqlite --json`
  (`registrationsTotal`, `heartbeatsTotal`, `unlinksTotal`, `sweepsTotal`).
- Manual prune: `t3 directory prune --db /var/lib/t3-connect/statev2.sqlite --retention 7d`.

Restart behavior:

- **Directory restart/upgrade**: registrations are durable in SQLite, so hosts remain visible
  across a directory restart (no re-registration storm). If the directory is briefly unreachable,
  hosts retry with backoff and keep known-device sessions up to the outage renewal cap (23 h).
  Rolling upgrade: stop the service (SIGTERM), replace `/usr/local/bin/t3`, start it again; the
  SQLite schema migrates forward on open (migrations are versioned in
  `connect_schema_migrations`; a DB newer than the binary is refused with a clear error).
- **Relay restart/upgrade**: the relay is stateless. Hosts reconnect with backoff
  (`T3_CONNECT_BACKOFF_MIN_MS`..`_MAX_MS`), re-register with the directory, and existing direct
  connections keep working; relay-only connections reconnect. Restart one relay at a time when
  running multiple relay URLs.
- **Host restart**: `t3 connect serve` handles SIGTERM by closing active device connections with
  `CloseReason.Shutdown`, stopping the reactor, and releasing the endpoint (`host_shutdown` +
  `host_close`). A graceful stop does not unlink the environment; run `t3 connect unlink` (or
  logout) to remove it from the directory. On restart the host reloads its authority from SQLite
  and re-registers with the same environment id (seq continues).
- **Unlink**: `t3 connect unlink` removes the directory entry and closes active connections with
  `CloseReason.Revoked`; devices must re-pair.

Backup/restore (directory + shared auth state):

```sh
# Stop the directory (and any server sharing the DB), then copy the database file and WAL:
sudo systemctl stop t3-directory.service
sudo cp /var/lib/t3-connect/statev2.sqlite* /var/backups/t3-connect/
sudo systemctl start t3-directory.service
```

If `sqlite3` is available, an online backup is also fine:
`sqlite3 /var/lib/t3-connect/statev2.sqlite ".backup '/var/backups/t3-connect/statev2-$(date +%F).sqlite'"`.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Host never registers | `t3 connect status --json`: `relayUrls`/`directoryUrl` configured, `GET /health` reachable from the host, TLS cert valid (wss/https only in production) |
| Directory returns `store_error` | `T3_CONNECT_DB` path exists/writable by `t3connect`, disk not full, schema version not newer than the binary |
| Direct upgrade never happens | UDP `3478`/relay range open both ways, `T3_CONNECT_STUN_ADDR` set if behind NAT, client not started with `--no-udp`; fallback stays on relay |
| Relay rejects connections | `INFERNO_PUBLIC_IP` and both 64-hex `TURN_*_SECRET`s set; `MAX_CONNS`/rate limits not exhausted; proxy forwards WebSocket `Upgrade` on `/ws` |
| `approved pending links cannot be revoked` | By design (matches t3code parity): revoke the device instead, or `t3 connect logout` / `pair revoke --all` which revokes all unspent links |
| Database locked / busy | SQLite WAL + `busy_timeout=5000` are set on open; avoid running `VACUUM` while the directory is serving; keep the DB on local disk (not NFS/SMB) |
