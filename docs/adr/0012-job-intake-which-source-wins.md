# Job intake: which source wins for title, company and location

When a job link is added, its details can come from schema.org data on the page, from the scraped page, and from one light AI read of the posting (`src/app/api/intake/route.ts`).

- **Schema.org pages:** the site's own fields win; the AI only fills gaps.
- **Scraped pages:** the AI's reading wins, because a scraped "title" is the browser-tab title ("Software Engineer | Acme Careers"), not the job title.
