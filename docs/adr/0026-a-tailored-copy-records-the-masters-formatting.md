# A tailored copy records the master's formatting, not only its text

A job's tailored copy keeps a baseline: the master's text per paragraph id, from when the copy was made or last pulled. "Save as master" uses it as the merge base, so it can tell what the student changed in the copy from what the master changed since. The baseline held text only, so the base took each paragraph's formatting (marks, alignment, spacing) from the current master. A bullet the master made bold after the copy was made then looked like an edit in the copy, and "Save as master" wrote the copy's old formatting back over the master.

So the copy also records `baselineFormats`: for each paragraph id, `JSON.stringify` of the master's paragraph node (its text, marks and attributes) as it was when that baseline entry was recorded (`src/lib/tailor.ts`, `withBaseline`). When the copy and the master agree on a paragraph, the master's node is recorded. "Save as master" takes the base's node from there when the recorded text is the baseline text, and falls back to the master's node as before otherwise. A formatting change the master made later is then kept, and a formatting change in the copy still reaches the master.

The formats are written wherever the baseline is written: making the copy, pulling, adding and leaving out master lines, removing lines, and saving as master. They are never part of the master, a PDF, an export, a submitted snapshot or an AI prompt.

## Consequences

- Copies made before this change have no recorded formatting. They keep the old behaviour, where a master restyle reads as the copy's edit, until they are reset to the master resume.
- The stored copy is larger: each paragraph's node is stored a second time, as a JSON string.
- The recorded node doesn't include a paragraph's list position, so a list change the master makes later can still be carried back.
- A tab still running the version before this change drops the recorded formatting when it saves, after which that copy compares text only.
- Whether a master line was replaced (`masterReplacedSince`) still compares against the text baseline with the master's current formatting, so restyling the master never makes the job page offer "Reset to master resume" in place of a pull.
