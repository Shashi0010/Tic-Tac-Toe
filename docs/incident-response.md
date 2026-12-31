# Incident response

Record the UTC time, versions, impact, last relevant change and aggregate observations. Keep credentials, player names, peer addresses and full room links out of tickets. Work on a local reproduction using synthetic rooms. Restrict any deployment or hosting changes to authorized operators.

| Situation | First checks | Containment and verification |
| --- | --- | --- |
| Dependency advisory | Confirm affected versions, direct parents, runtime versus build exposure and available fixes. | Hold affected releases, patch on a branch and rerun both audits and regression tests. |
| Admission or resource pressure | Review process start time, waiting and active rooms, resident memory, rate counters and shared proxy effects. | Protect current games, reduce optional work and review admission settings. Check recovery with two ordinary clients before relaxing limits. |
| Credential disclosure | Identify the affected credential and where it was shared without copying it into logs. | Revoke or rotate at its issuer, update private configuration, verify old access fails. End affected games for seat leaks. Removing a committed value alone is insufficient. |
| Missing analytics | Compare event timestamps, release, consent, export drops and errors, provider availability, quota and dashboard cache age. | Keep play available. Disable product export independently if needed. Missing events are not replayed. Reconcile with a controlled session after recovery. |
| Deployment or recovery failures | Compare both SHAs, readiness, last restart, browser policy errors, expired seats and recovery counters. | Hold rollout. Restore compatible builds and settings together if necessary. A restart clears in-memory rooms. Inform affected players through approved channels before planned disruption. |

After mitigation, confirm the original user journey and neighboring behaviors. Document confirmed causes separately from hypotheses, remaining impact, recovery time, prevention test, owner and follow-up date.
