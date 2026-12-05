# PDF import guesses a one-line heading's line height

PDF import reads a paragraph's line height from the distance between its own lines. A paragraph with one line has no such distance, so the import uses the document's line height, measured from the body text. The space above the next paragraph is then whatever is left of the gap between the two baselines.

For a one-line heading this guess can be wrong. Take a resume whose body is at line height 1.5 and whose heading is at the editor's default of 1.15, with 6pt above the paragraph after the heading. The gap below the heading can be explained two ways: the heading at 1.5 with almost no space below it, or the heading at 1.15 with 6pt. The PDF looks the same either way.

So `writtenRatio` in `src/lib/import/pdfToDoc.ts` gives a one-line paragraph the editor's default line height when all of these hold:

- its text size differs from the next paragraph's by more than 0.5pt, so it is a heading-like line that the body measurements say nothing about;
- the document's line height would leave under 2pt of space below it;
- the default would leave at least 2pt.

The same line height is written on the paragraph and used to work out the space above the next one, so the imported resume lays out where the PDF did either way.

## Consequences

- A one-line paragraph at body size keeps the document's line height. A list of one-line bullets in a 1.5 document comes back at 1.5, with no space added between them.
- A heading genuinely set at the document's line height, with less than 2pt below it, comes back at the default line height with a little space above the next paragraph. It looks the same, but the attributes differ from the original.
