# Resume uploads are capped at 4 MB

Vercel rejects request bodies over about 4.5 MB before the route runs, so `src/app/api/parse-resume/route.ts` caps uploads at 4 MB and answers 413 with a readable message. Raising the cap past Vercel's limit fails at the platform, with no message the student can understand.
