# Job links connect only to checked addresses

A pasted job link is fetched by the server, so `src/lib/fetch-job.ts` refuses private, loopback and link-local addresses. Checking the hostname once and then calling the global `fetch` is not enough: `fetch` resolves the name again, and a DNS name can answer public for the check and internal for the connection (DNS rebinding).

So `fetchPublic` sends every user-controlled request (the link, each redirect, the Lever company page) through undici's own `fetch` with `publicAgent`, an undici `Agent` whose connection lookup is `publicOnlyLookup`. The same lookup that is checked is the one the socket connects to. `assertPublicUrl` still runs first, for its clearer messages.

Going back to the global `fetch` for these requests, or dropping the `dispatcher`, reopens the gap. `tests/fetch-job-rebinding.test.ts` fails if that happens. The Agent sets `allowH2: false` so job pages are still fetched over HTTP/1.1, as the global `fetch` did.
