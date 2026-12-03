# Status changes re-read the job row; the "what you sent" snapshot is written once

A job's status can change on several devices. Changing it re-reads the row first, so a stale tab decides from what is stored (another device may already have marked it Applied). The first move into a sent status freezes a snapshot of what was sent (the tailored copy, or the master), and that snapshot is only written if the row has none: if another device froze one first, that one is kept. The status rules live in `applyStatusChange`, which the dashboard and the job page share.
