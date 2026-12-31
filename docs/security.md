# Security and operational limits · 1.3.0

## Trust boundaries

One Node process owns game state. The public code locates a room and allows a guest to fill its open seat. It is not proof of seat ownership. Only share links with intended players. The server binds seats to current sockets. Resume requires a private per-seat credential. A successful takeover replaces the previous socket's authority. A room closure or expiry invalidates both seats. There is no account recovery, cross-device identity or durable match history in the default configuration.

The browser now saves only code and token for a seat. Existing 1.2 records remain readable and are rewritten on successful recovery. Storage is cleared for known ended or unavailable seats. A disconnected browser can retain a stale entry until it tries to return. Local storage is accessible to same-origin scripts. Use HTTPS and protect the origin. Do not put tokens in URLs, logs, screenshots or reports.

WebSocket only, with a 4096-byte message limit. The server rejects unexpected browser origins. Render defaults to the two Vercel addresses, local development to localhost and 127.0.0.1 on port 5173. WEB_ORIGINS overrides these with a comma-separated list of exact origins, without trailing slashes. Non-browser clients may have no Origin header, so every operation still requires server-side validation and authorization. Zod rejects unexpected fields, unsafe numbers, unsupported actions and control characters in names. The server orders transitions by room and verifies round, revision and turn.

## Capacity settings

| Variable | Default | Valid range | Purpose |
| --- | ---: | ---: | --- |
| MAX_ROOMS | 200 | 1–10000 | In-memory rooms plus new reservations awaiting publication |
| MAX_CONNECTIONS | 600 | 1–30000 | Concurrent game transports. The HTTP server has 64 additional connection slots. |
| WAITING_MS | 1800000 | 1–86400000 | Connected solo room lifetime from creation or return to waiting. Sync does not renew it. |
| GRACE_MS | 600000 | 1–86400000 | One player away while another stays connected |
| EMPTY_MS | 1800000 | 1–86400000 | All players disconnected |

Invalid values fail startup. These are starting limits, not measured hosting capacity. Allow headroom for reconnects, multiple tabs and users at the lobby. At the room limit new rooms are refused. Existing rooms can still be joined and resumed if connections are available. A connection ceiling may delay reconnects. Active two-player matches have no inactivity timer. Housekeeping runs once per second. Limits and counters reset on restart.

## Rate limits

Token buckets start full, allow bursts, and refill continuously. The server accepts one outstanding game action per socket. A normal rate rejection leaves game state unchanged. The app retries a limited resume after five seconds. A sustained packet overrun closes the transport so a normal client can reconnect.

| Socket operation | Burst | Refill per minute |
| --- | ---: | ---: |
| All packets | 90 | 600 |
| Create | 5 | 10 |
| Join | 10 | 30 |
| Resume | 12 | 30 |
| Move | 24 | 240 |
| Rematch | 8 | 60 |
| Sync | 10 | 30 |
| Leave | 5 | 15 |
| Invalid action | 10 | 15 |
| Browser analytics | 15 | 30 |

Independent per-peer buckets allow 300 connections, 60 creates, 120 joins, 180 resumes and 120 diagnostic submissions per minute with matching burst sizes. Diagnostics also share a 600 per minute ceiling and a 512-byte body cap. Each peer map retains at most 2048 entries, shares a fallback bucket at capacity and prunes idle entries after 60 seconds on its next sweep. These limits use the direct network peer. Render may present a shared proxy address. Do not trust arbitrary forwarded headers. Review actual behavior after an approved rollout and tune for shared networks. Single-process controls cannot prevent upstream traffic saturation.

## Browser, metrics and analytics

The Vercel header configuration allows first-party assets and connections to the production Render service. Coordinate endpoint changes with the CSP and tests. The production build emits fonts as files. HSTS is scoped to the served host. Use a separate local development server. The monitoring HTML uses per-response nonces. Metrics require a bearer secret of at least 32 characters, sent only over HTTPS outside local testing. The public dashboard shell contains no private snapshot. Generate a random secret in the hosting secret manager. Do not put server secrets in VITE variables.

The private dashboard adds waiting rooms, process resident memory, capacity and rate-limit counts, product export failures and drops at the exporter or per-player output budget. Input throttles count separately. Admission rejections can occur before a product attempt is counted. Aggregate monitoring can include rejection counts. It never needs a peer address or room code. Treat client events as untrusted. Consent withdrawal clears browser tracking even when its telemetry budget is exhausted. Anonymous room events remain independent. Production export is disabled in local test fixtures.

## Maintenance

The security workflow audits the locked runtime and full trees on pushes, pull requests and weekly. High or critical results fail the check. Investigate lower-severity findings too. The release baseline is zero findings in both trees. Review advisories against dependency paths and actual use. If a future exception is needed, document scope, compensating controls, owner and expiry before proposing a change to the gate. Dependabot proposes npm and GitHub Actions changes for review. No auto-merge. Repository settings such as secret scanning, required checks and private reporting must be checked separately on GitHub.

Run npm ci, npm run build, npm test, npm run lint -w apps/web and npm run test:e2e. The 100-round stress fixture advances token-bucket time to model human pacing, without advancing game expiry. The separate security suite runs the actual server on the real clock. The compiled-page browser test loads local assets with the checked-in CSP and the test API origin substituted. It cannot establish what Vercel actually serves. See the [release checklist](release-checklist.md).
