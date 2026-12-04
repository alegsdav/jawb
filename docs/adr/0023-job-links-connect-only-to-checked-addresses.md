# Job links connect only to checked addresses

A pasted job link is fetched by the server, so `src/lib/fetch-job.ts` refuses private, loopback and link-local addresses. Checking the hostname once and then calling the global `fetch` is not enough: `fetch` resolves the name again, and a DNS name can answer public for the check and internal for the connection (DNS rebinding).

So every request the fetcher makes (the link, the Lever company page, and the Greenhouse, Lever and Ashby API calls, whose paths come from the link) goes through `fetchPublic`. It sends each request through undici's own `fetch` with `publicAgent`, an undici `Agent` whose connection lookup is `publicOnlyLookup`, so the lookup that is checked is the one the socket connects to. It follows redirects itself and runs `assertPublicUrl` on every hop, because a socket opened to an IP address skips the lookup.

Going back to the global `fetch` for these requests, dropping the `dispatcher`, or letting undici follow redirects reopens the gap. `tests/fetch-job-rebinding.test.ts` and the dispatcher and redirect tests in `tests/fetch-job-ssrf.test.ts` fail if that happens. The Agent sets `allowH2: false` so job pages are still fetched over HTTP/1.1, as the global `fetch` did.
