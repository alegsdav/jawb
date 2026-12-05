# The server owns when a check-in was last shown

The tutor posts a check-in when a student's resume hasn't changed for `TUTOR_CHECKIN_DAYS`. The server needs to remember when it last posted one, so it doesn't post another too soon.

That time is stored as `checkin_last_at` in `tutor_profile.nudge_state`, not in `tutor_profile.settings`. About Me saves `settings` as one whole object from its own copy. A time the server wrote into `settings` could be dropped by About Me's next save, and the check-in would then be posted again. For the same reason, the server never writes `settings`. The student's own choices stay in `settings`: whether check-ins are on (`checkin`) and how long one is snoozed (`checkin_snoozed_until`).

The server claims a check-in before posting it, with a compare-and-set on `checkin_last_at` (`src/lib/tutor/checkinServer.ts`). Two thread loads at the same moment therefore post at most one. If the message can't be saved, the old time is put back.

## Consequences

- `parseNudgeState` in `src/lib/tutor/react.ts` must keep `checkin_last_at`, because the tutor saves `nudge_state` as a whole after each turn. A turn that started before a check-in was claimed can still save the older time, which can allow one extra check-in later.
- A check-in isn't posted while the newest message is an unanswered tutor question (other than an earlier check-in), so it can't break a pending link question.
