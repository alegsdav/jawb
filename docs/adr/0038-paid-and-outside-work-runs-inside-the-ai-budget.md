# Paid and outside work runs inside the AI budget

The README says every route that calls Gemini runs inside `withAiBudget`. Two routes did work before the check (JAWB-77): job prep embedded the posting's requirements, and company research fetched the careers page (up to 15 seconds and 2 MB). A student who was out of budget still triggered both.

So the reservation comes first:

- **Job prep** (`src/app/api/jobs/[id]/prep/route.ts`): one `match_map` reservation wraps all of `buildMatchMap`: the embeddings and up to two match calls. If any Gemini call answered and the run still fails (`MatchError`), the reservation is counted as `ok`, because the model really ran. Only a run that never reached the model is `failed` and goes uncounted. A first attempt plus a retry count as one call.
- **Company research** (`src/app/api/jobs/[id]/research/route.ts`): the page fetch runs inside the `company_research` reservation. A page that can't be read throws inside it, so it's `failed` and not counted. The reservation is held while the page loads, which can briefly fill one slot of the light limit.

## Consequences

- Don't split `buildMatch` back into separate `embed` and `generateMatch` deps outside the reservation, and don't fetch the research page before it.
- Embeddings are not metered in `ai_usage` tokens: `embedTexts` returns no usage.
