# Access: invited accounts or the allow-list, checked on every request

Only two kinds of account may use the app (`src/lib/supabase/allowlist.ts`):

- accounts made through `/signup` with an invite code, marked `app_metadata.invited === true` by the server with the service-role key (users can't change `app_metadata`), and
- emails on `ALLOWED_EMAILS`, so the owner's account from before invites keeps working.

Everyone else is signed out, so an account created any other way (for example if Supabase sign-ups were left on) gets nothing. The check runs after sign-in, in `src/middleware.ts` on every request and in `requireUser()` for API routes.

## Consequences

- `allowlist.ts` imports nothing from Next.js or Node, because middleware runs on the Edge runtime.
- The middleware matcher leaves `fonts/` public: the signed-out login and signup pages load their font from there.
- Server Components can't set cookies, so `src/lib/supabase/server.ts` ignores the cookie write there; the middleware refreshes the session instead.
- The `(app)` layout is `force-dynamic`: its pages need the signed-in user and the Supabase environment at request time, never at build time.
- When the middleware signs out an account that isn't allowed, it copies the cookie removals `signOut` queued onto its own response and also expires every remaining `sb-` cookie, so no stale session survives a sign-out that only partly cleared it.
