# The tutor nonce is fixed per conversation

Providers discount a prompt's start when it matches one they saw recently (prompt caching), but only when that start is byte-identical. The tutor's fenced data blocks used a random nonce on every message, and the first block (memory) sits right after the rules. So everything after the rules changed each turn, and only about 13% of the input was cached. In the job tutor, the job rules came after the student's memory and resume, so they never cached either.

## Decision

- The message routes pass `nonce: threadNonce(user.id, jobId | null)`. `threadNonce` is the first 20 hex characters of SHA-256 over `jawb-tutor-nonce:${userId}:${jobId ?? "master"}` (`src/lib/tutor/threadNonce.ts`). Every message of one conversation gets the same nonce.
- The job system prompt puts `JOB_RULES` right after `TUTOR_RULES` (the `extraRules` input), before the student's memory and resume.
- Openers, summaries and the check-in reactions (`react.ts`) keep their random nonces. Evals and other callers that pass no nonce keep the random default.

## Why it is safe

- `escapeData` still escapes every closing tag in data (`CLOSE_TAG`) and strips the nonce from it, so a data block cannot end early whatever the nonce is. The nonce is a second layer.
- A job posting's author does not know the student's user id or the job id, and the hash cannot be reversed to them.

## Consequences

- The nonce is the same for every message in a conversation. A model reply that echoed it could be reused within that conversation. Closing-tag escaping still blocks that.
- Don't put anything per-turn ahead of the rules in the system prompt. It would break the cache again.
- Don't make the nonce depend on anything that changes during a conversation.
- Once a student's memory is over the retrieval budget, the memory picked for the prompt depends on the latest message, so the cached prefix ends at the rules. Everything before the memory still caches.
