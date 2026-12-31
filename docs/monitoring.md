# Production monitoring · Release 1.3.0

See [security and resource limits](security.md) for the private capacity, memory, authorization and telemetry counters introduced after 1.1.1.

The game runs without a monitoring account or a database. Health checks and release metadata are always available. Detailed metrics, client reports and external export have separate switches. No player profiles, session replay or product analytics are included.

## Local review

Use Node 24 and run `npm ci` and `npm run build` at the repository root. The following example uses PowerShell and prints a new token for this local session only. Keep the server terminal open.

```powershell
$env:MONITORING_ENABLED='1'
$env:MONITORING_TOKEN=(node -p "require('node:crypto').randomBytes(32).toString('hex')")
$env:MONITORING_TOKEN
$env:MONITORING_EXPORT='0'
$env:REDIS_URL=''
npm.cmd start -w apps/server
```

In another terminal run the following from the same directory.

```powershell
$env:VITE_MONITORING_ENABLED='1'
npm.cmd run dev -w apps/web
```

Play a round at [localhost:5173](http://localhost:5173/) with two browser profiles. Open the [local dashboard](http://localhost:3001/monitoring) and enter the temporary monitoring token. Refresh the dashboard to see the new snapshot. Lock it when finished. A reload or navigation clears access in that tab. The dashboard never stores the token in web storage or URLs.

## Configuration for a future release

| Location | Setting | Behavior |
| --- | --- | --- |
| Render | `MONITORING_ENABLED=1` | Enables service counters and the restricted browser diagnostics receiver |
| Render secret | `MONITORING_TOKEN` | Generate at least 32 random bytes and encode as hex. The dashboard and metrics routes stay off with fewer than 32 characters |
| Vercel Production only | `VITE_MONITORING_ENABLED=1` | Enables browser diagnostics at build time. Vercel preview builds force this off |
| Render | `MONITORING_EXPORT=1` | Optional PostHog export on the master Render service only. Leave unset for the local-only dashboard |
| Render secret | `POSTHOG_PROJECT_TOKEN` | Optional project ingestion token. Never use a personal API key or expose the dashboard token in Vite |
| Render | `POSTHOG_REGION` | Set to `us` or `eu` to match the project |
| Existing hosts | `RENDER_GIT_COMMIT`, `VERCEL_GIT_COMMIT_SHA` | Hosting metadata. Both must supply the full commit for the release check |

Keep `REDIS_URL` unset. The previous release's optional game storage integration is independent. Monitoring never writes to it. Keep `GAME_LOG` disabled unless investigating an incident. This release removes raw room codes and game results from its optional transition logs.

## What the endpoints mean

| Route | Visibility | Purpose |
| --- | --- | --- |
| GET /health | Public | Liveness of the HTTP server |
| GET /ready | Public | 200 for a listening socket engine with any configured room store ready. 503 otherwise. Monitoring availability never affects this check |
| GET /version | Public | Backend version, protocol and commit |
| GET /version.json | Public on Vercel | Built frontend release metadata |
| GET /monitoring | Token must be configured | Sign-in shell, no metrics in the initial document |
| GET /metrics | Bearer token | Aggregate JSON snapshot, no caching |
| POST /diagnostics | Allowed browser origins | Small text/plain JSON reports, strict field allowlist, 512-byte payload limit and a 600-report per minute service budget |

Use HTTPS in production. Enter the dashboard secret only at the backend's own `/monitoring` page. Keep access restricted to operators. Rotate it by replacing the Render secret. If changing Render settings causes a restart, existing in-memory rooms and counters will be lost.

## Operational dashboard

Read the start time before comparing counts. A process replacement clears all counters. The dashboard never polls automatically. It shows current rooms, paused rooms and sockets, counts since startup, the last 20 incidents, and p95 of the most recent 512 durations in each category. Sparse p95 measurements are not representative. The last 512 observations can span multiple days.

- Server counts distinguish accepted actions from rejected actions. Invalid requests, full rooms and stale moves are ordinary validation outcomes. They do not by themselves produce exception alerts.
- Browser timings cover initial connection, subsequent reconnection, room creation, joining, accepted moves, rematches and successful seat restoration. Since 1.1.1, reconnect timing runs from the first unexpected interruption through successful reconnection, including retries. Back, Forward and cached-page restores discard pending timers. Seat restoration is measured separately. The initial connection time may include Render startup. It is not a confirmed cold-start measurement.
- A suspected stall requires an unacknowledged or unavailable move or rematch followed by a failed sync. Only one report is emitted per unresolved episode. An idle player never triggers it. A successful sync or restoration ends that episode.
- A recovery warning requires at least 20 successful or technically failed restoration attempts in the current and preceding 14 minute buckets, with more than 10% failing. Expired rooms and busy seats are excluded. The warning clears when the rolling sample recovers. A persistent problem can generate one incident every ten minutes.
- `seat_busy` covers another open tab. `restore_unavailable` includes expired rooms and invalid seats. `restore_failed` covers technical attempts. Retries count as attempts. Client reports are best effort and may be missing during outages or when a privacy preference blocks them.
- Browser events are untrusted. An origin check is not authentication. Confirm reports against server signals before responding. Browser signals do not control gameplay or automatic restarts.
- Error categories are intentionally coarse. No raw stack, error message, full URL, player identity, room identifier, credential or board is attached. The browser adds broad device and browser categories. Do Not Track and Global Privacy Control disable browser reports. The application server still receives ordinary network metadata. Review privacy disclosures and consent before enabling production collection.

## Free hosted integrations

These are activation steps for a future deployment. No account, monitor, notification destination, or billing changes are made by the code.

1. **Render**. After confirming the live version includes the new routes, set Health Check Path to `/ready`. Check failure email notifications and verify a test destination. Keep the existing free instance. [Health checks](https://render.com/docs/health-checks) · [Notifications](https://render.com/docs/notifications)
2. **UptimeRobot**. On the free plan create one HTTPS monitor for the Vercel homepage with a five-minute interval, outage and recovery emails. Confirm the contact. Avoid periodic Render checks that keep a free instance awake. An HTTP 200 alone does not verify gameplay. [Free plan](https://uptimerobot.com/pricing/) · [Render sleep behavior](https://render.com/docs/free)
3. **PostHog, optional**. Use a dedicated free project without a payment method. Leave replay and autocapture off. Enable export only after checking the region and workspace settings. One aggregate `production_health` event is eligible per nonempty minute. Each exception category is limited to one sample per ten minutes per process. Delivery has a three-second timeout, at most three concurrent requests and no retry queue. Failed sends increment the export failure count. Fatal crashes may terminate the process before export. Check Render logs too. [Free limits](https://posthog.com/pricing) · [Capture API](https://posthog.com/docs/api/capture)
4. **History and alerts**. For an optional PostHog view, sum minute counts by release, watch the rolling p95 snapshots, and filter exception events by side and type. Do not average percentiles or count service IDs as users. Test a notification on a free integration you already use. Otherwise review the dashboard manually and rely on Render and UptimeRobot email. [Error alerts](https://posthog.com/docs/error-tracking/alerts)

## Verification and incidents

Run `npm test`, `npm run lint -w apps/web`, `npx playwright install chromium` and `npm run test:e2e` locally. Set `PW_CHANNEL=chrome` to use an installed Chrome browser. Tests use local services and simulated outages. The optional older restart test needs an isolated `TEST_REDIS_URL` and is skipped by default.

After both hosts have released the same commit, run the **Verify live release** GitHub Actions workflow on master or run `npm run check:release` from that commit. It compares both services with the expected SHA, release and protocol, checks liveness and readiness, and opens a real Socket.IO connection without creating a game. It does not deploy, retry indefinitely or change provider settings. Allow for Render startup, then confirm a two-browser match, reload and rematch.

- **Unavailable site or backend**. Check provider notifications, health, readiness and deployed SHAs first. A version mismatch calls for completing the paired release or rolling both components back together.
- **Repeated stalls or recovery failures**. Review recent incidents, release, rejected actions, timeouts and the last restart. Reproduce with two isolated profiles. Distinguish a missing in-memory room after a restart from a failed connection.
- **Telemetry outage**. Check export failures and quota. Disable export first if necessary. Keep the game available. No telemetry is replayed after an outage.
