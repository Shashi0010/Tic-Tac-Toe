# Product analytics · 1.4.0

The event schema continues from 1.2.0. Admission controls may reject requests before a product attempt is recorded. Inspect the [private counters](security.md) alongside conversion reports.

Both switches default off. No migration or additional service is needed.

* Render uses PRODUCT_ANALYTICS_ENABLED=1, the existing POSTHOG_PROJECT_TOKEN and POSTHOG_REGION (us or eu). Export requires RENDER_SERVICE_ID and RENDER_GIT_BRANCH=master. Product collection is independent of MONITORING_EXPORT.
* Vercel production uses VITE_PRODUCT_ANALYTICS_ENABLED=1 at build time to offer the optional browser analytics switch in Privacy. Enable both together. The browser never receives the PostHog token. Disable server export first to stop all product events, then rebuild without the browser switch.
* Keep the PostHog project on the free plan with paid overage disabled. Check total project usage before enabling. One continuously running server allows 100 initial events plus 17 per minute, at most 758,980 over 31 days. Each restart resets credit. Monitoring, other projects and concurrent servers have separate usage. This is a traffic limit, not an account billing guarantee.
* Export is best effort with a three-second timeout, 64 outstanding requests, no retries and no disk queue. Bursts and outages can lose events and bias conversion. Check Render warnings and PostHog event volume before interpreting drops. Timelines are discarded at close or process restart. No synthetic abandonment on restart.

## Data contract

Every event has release, entity_type and a prefixed distinct_id. Use distinct_id for uniqueness. No person profiles, geo lookup, web SDK, replay, raw URLs, board, room code, name, seat token or browser IP are forwarded.

Room events cover all games when server export is on, independently of optional browser analytics. Each room gets a fresh random ID with no browser mapping. Every event has age_ms, phase, round and completed (cumulative rounds finished). Times include pauses.

* room_created → room_activated (both online for the first time) → round_started → round_first_move → round_completed. The last two carry duration_ms from round start. Completion includes moves and outcome (X, O, draw).
* rematch_started carries delay_ms since previous completion and the new round number. A round_started follows every rematch. X always opens.
* room_paused → room_resumed (pause_ms). room_closed includes reason (leave or expired) and stage (waiting, before_move, playing or finished). A pause alone is never an exit.

Player events require explicit browser opt-in. DNT or GPC overrides opt-in at page load. Withdrawal clears ttt-analytics and stops future browser tracking, leaving historical PostHog events intact. The browser ID is specific to the origin and browser profile. A visit ID covers one page load and survives socket reconnects. Properties include visit and device (mobile below 768px, otherwise desktop). Limit of 30 signals per minute per connection. Never combine browser and room identities.

* app_visited counts connected opted-in page loads. invite_opened counts initial room URLs without a saved seat. invite_code_copied, invite_link_copied and invite_shared record successful API calls, not recipient delivery.
* room_create_attempted, room_join_attempted, room_create_failed and room_join_failed cover schema-valid server requests. player_room_entered includes method (create or join). Failures use bounded reason values. Network failures before arrival need production monitoring.
* player_activated is emitted on the first accepted move per socket per UTC day. Count distinct browsers to remove reconnect duplicates. resume_selected and leave_selected are explicit UI actions. player_recovered and player_recovery_failed cover server resume requests, including automatic retries.

## Five PostHog dashboards

Use UTC and save each SQL block as a separate insight. Verify queries against the project after rollout. Use the release property to isolate a version when investigating regressions. Avoid release filters across retention windows.

### 1. Weekly multiplayer rooms completing a round

```sql
SELECT toStartOfWeek(timestamp, 1) AS week,
       uniqExact(distinct_id) AS successful_rooms, count() AS rounds
FROM events
WHERE event = 'round_completed' AND timestamp >= now() - INTERVAL 90 DAY
GROUP BY week ORDER BY week
```

Compare complete weeks. Add Trends for unique app_visited and player_activated browsers by day, week and month.

### 2. Acquisition and activation

```sql
SELECT count() AS created, countIf(active > 0) AS activated,
       countIf(moved > 0) AS played, countIf(finished > 0) AS completed
FROM (
  SELECT distinct_id, minIf(timestamp, event = 'room_created') AS born,
         countIf(event = 'room_activated') AS active,
         countIf(event = 'round_first_move') AS moved,
         countIf(event = 'round_completed') AS finished
  FROM events
  WHERE properties.entity_type = 'room' AND timestamp >= now() - INTERVAL 30 DAY
    AND toInt(properties.age_ms) <= 1800000
  GROUP BY distinct_id
  HAVING countIf(event = 'room_created') > 0 AND born <= now() - INTERVAL 30 MINUTE
)
```

Divide each stage by created. Add median and p95 age_ms by milestone for round 1. Add a separate 30-minute browser funnel from invite_opened to room_join_attempted to player_room_entered (method join), holding visit constant. Show successful shares and copies separately. No cross-browser attribution.

### 3. Gameplay depth and replay

```sql
SELECT count() AS activated, avg(depth) AS rounds_per_room,
       countIf(depth >= 3) AS three, countIf(depth >= 5) AS five,
       countIf(depth >= 10) AS ten
FROM (
  SELECT distinct_id, countIf(event = 'round_completed') AS depth
  FROM events WHERE timestamp >= now() - INTERVAL 30 DAY
    AND event IN ('room_activated','round_completed')
  GROUP BY distinct_id HAVING countIf(event = 'room_activated') > 0
)
```

```sql
SELECT toInt(properties.round) - if(event = 'rematch_started', 1, 0) AS prior_round,
       countIf(event = 'round_completed') AS eligible,
       countIf(event = 'rematch_started') AS replayed
FROM events
WHERE event IN ('round_completed','rematch_started')
  AND timestamp >= now() - INTERVAL 30 DAY
  AND if(event = 'rematch_started', timestamp - toIntervalSecond(intDiv(toInt(properties.delay_ms),1000)), timestamp)
      BETWEEN now() - INTERVAL 30 DAY AND now() - INTERVAL 5 MINUTE
  AND (event = 'round_completed' OR toInt(properties.delay_ms) <= 300000)
GROUP BY prior_round ORDER BY prior_round
```

Divide replayed by eligible for round one and subsequent rounds. Add round_completed breakdowns by outcome and moves, plus median duration_ms.

### 4. Returning active browsers

```sql
SELECT cohort, count() AS browsers,
       countIf(has(days, addDays(cohort, 1))) AS d1,
       countIf(has(days, addDays(cohort, 7))) AS d7,
       countIf(has(days, addDays(cohort, 30))) AS d30
FROM (
  SELECT distinct_id, min(toDate(timestamp)) AS cohort,
         groupUniqArray(toDate(timestamp)) AS days
  FROM events WHERE event = 'player_activated' GROUP BY distinct_id
)
GROUP BY cohort ORDER BY cohort DESC
```

Divide by cohort size only after the return day ends. First seen means first observed within available history. Consent, cleared storage, device changes and aliases affect coverage.

### 5. Product quality

```sql
SELECT event, properties.reason, properties.stage, count() AS total
FROM events WHERE timestamp >= now() - INTERVAL 7 DAY
  AND event IN ('room_closed','room_paused','room_resumed','player_recovered',
    'player_recovery_failed','room_join_failed','room_create_failed')
GROUP BY event, properties.reason, properties.stage ORDER BY total DESC
```

Compare pause_ms percentiles with production_health reconnect timings. Show recovery successes divided by all recovery attempts and join failures divided by join attempts. Separate expiry from explicit leave and finished games from interrupted rounds.

## Verification

Run npm test, npm run build, npm run lint -w apps/web and npm run test:e2e. The integration test substitutes an in-process fetch receiver in a child server. Chrome tests inspect socket frames with remote export disabled. After an approved rollout, check one opted-in host and one untracked guest through a win, refresh, replay and leave. Expect one room ID, one player ID, two starts and one completion. Confirm no private fields in PostHog before sharing dashboards.
