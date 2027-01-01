# Release checklist

## Before approval

- [ ] Review diff, configuration, dependency paths and migration implications. Check the lockfile on a clean npm ci.
- [ ] Run npm audit --package-lock-only and npm audit --package-lock-only --omit=dev. Review every finding. Do not force major upgrades.
- [ ] Run build, lint, server and browser suites as described in the README. Confirm no product exports during local tests. Record any skipped optional checks.
- [ ] Verify shared network play, seat takeover, refresh, Back, rematches, waiting expiry, room capacity and recovery. Inspect the private dashboard with a local test secret.
- [ ] Record the previous compatible frontend/backend commits and environment settings. Plan for room loss on server replacement. Release 1.2 clients require a name in saved seats, so rolling back to them can also affect newly written seats.
- [ ] Obtain approval for publication. GitHub workflow files alone do not enforce branch rules or block an automatic hosting deployment.

## Final polish checks

- [ ] Check both the lobby and a direct invitation on desktop and small screens. Try a pasted code, a full invitation, a lookalike domain and a delayed socket connection. Confirm Retry keeps both inputs.
- [ ] Check Privacy with the keyboard. Test analytics withdrawal separately from clearing test recovery keys. Confirm old names disappear and sync cannot recreate a cleared key.
- [ ] Verify the 1200 × 630 preview in the build. After publication, check the public image URL and a real invitation preview without exposing a private seat.
- [ ] Review the Git history and built browser assets for credentials. Keep deployment credentials and monitoring tokens out of public build variables.
- [ ] Check Vercel and Render plan names, Render payment and usage settings, PostHog billing limits, UptimeRobot plan and GitHub Actions overage controls. Keep account and payment details out of the repository.

## After an authorized publication

- [ ] Review GitHub checks and private security settings. Verify production origins, environment flags, provider limits, active rooms and expected release SHA before replacing the server.
- [ ] Check live HTML headers for both lobby and direct room paths, verify the monitoring CSP, then run npm run check:release from the released commit.
- [ ] Verify one ordinary two-player game, reload, score preservation, rematch, leave, monitoring and analytics consent. Check browser console for blocked resources. No load testing in production.
- [ ] Check rejection trends, resource usage, reconnects and telemetry after rollout. If degraded, follow [incident response](incident-response.md).
