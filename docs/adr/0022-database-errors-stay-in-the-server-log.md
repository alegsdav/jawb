# Database errors stay in the server log

API routes log the raw database or AI error with `console.error` and send the page only a plain message (`dbErrorMessage`, or a fixed sentence). Raw messages can name tables, columns and policies, which a student doesn't need to see (`src/app/api/*/route.ts`).
