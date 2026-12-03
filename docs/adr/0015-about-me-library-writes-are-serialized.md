# About Me library writes run one at a time

Changes to the About Me library from the resume page go through one promise chain (`libraryQueue` in `src/app/(app)/resume/page.tsx`), so an Undo never overtakes the change it undoes. Running the writes in parallel could apply them out of order.
