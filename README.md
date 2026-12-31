# Tic Tac Toe

Release 1.2.0 adds optional PostHog product analytics. See the [analytics guide](docs/product-analytics.md) for privacy choices, event definitions, export limits and dashboard queries.

Release 1.1.0 adds health probes, a private in-memory monitoring dashboard and optional error reporting. See the [monitoring guide](docs/monitoring.md) for local review, privacy controls, alert setup and release verification. Monitoring requires no database.

Play a friend across two browsers. Create a game, then share the six-character code or the invitation link. X goes first. Either player can start the next round after a win or draw. The scoreboard belongs to the room.

## Run locally

Use Node 24 and npm. Run these from the repository root.

```sh
npm ci
npm run build
npm start -w apps/server
```

In a second terminal run `npm run dev -w apps/web`. Open [the lobby](http://localhost:5173/) in two separate browser profiles or a normal window and a private window. Tabs in one profile share the saved seat. The production build uses the configured production endpoint, so use the development server for local play.

## Recovery and game rules

- A server-issued private seat credential lives in this browser's local storage for each room. The invitation link contains only the public code. Use the same browser profile and origin to return. Clearing site data removes access to the seat.
- Refresh restores a seat automatically. Back to the lobby keeps a Resume game shortcut. Entering a saved room code also restores that seat. Explicitly ending a match closes it for both players.
- A second tab can request control. The old tab then loses the ability to play. A disconnected player retains their seat for ten minutes while the other player waits. When everyone disconnects, the room is held for thirty minutes.
- The game server serializes actions per room. Each accepted move changes the board revision. A second copy of an old move cannot change the board. Rematches require the finished round number. A simultaneous second rematch cannot clear the following round.
- The server stores private tokens separately from public room data. Use TLS and protect storage access. Avoid logging action payloads.

## Environment

| Variable | Purpose |
| --- | --- |
| PORT | Game server port, default 3001 |
| WEB_ORIGINS | Comma-separated browser origins. Defaults include localhost and 127.0.0.1 on port 5173 and the existing Vercel site |
| VITE_SERVER_URL | Game server URL at frontend build time. Defaults to localhost in development and the existing Render endpoint in production |
| REDIS_URL | Optional private Redis connection string for room recovery across game server restarts |
| GRACE_MS | Single missing player grace period, default 600000 |
| EMPTY_MS | Abandoned room lifetime, default 1800000 |
| GAME_LOG | Set to 1 for transition and rejection logs without credentials |

Use one game server process. Without Redis, the server holds rooms in memory and a process restart clears them. With Redis, it writes snapshots before broadcasting and refreshes their expiry while participants remain active. A replacement server restores the room on demand. The storage service must retain its data. Multiple concurrent game server instances would need coordinated writes and a shared Socket.IO adapter.

This branch changes both ends of the socket protocol. Existing sessions from the old protocol cannot be imported. Coordinate any future release of the client and server. Build the server before running its start command. Configure the web root as `apps/web` so its Vercel rewrite serves direct room URLs.

## Tests

```sh
npm test
npm run lint -w apps/web
npx playwright install chromium
npm run test:e2e
```

Set `TEST_REDIS_URL` to an isolated test instance to include the process replacement test. The socket tests use local ephemeral ports. The browser suite uses local port 5197 and a separate local server. Set `PW_CHANNEL=chrome` to use an installed Chrome browser. The GitHub workflow runs checks only.
