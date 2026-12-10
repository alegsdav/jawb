# Edits to a job copy never change About Me

On the master resume, a structural edit also updates About Me (the bullet library). Removing an entry marks its experience as off the resume. Removing a bullet keeps it as a saved bullet. `applyDocOp` in `src/lib/tutor/docOps.ts` returns these changes as `library` updates.

A job copy is a throwaway version of the master, cut down for one posting. If its edits wrote to About Me, tailoring one job would quietly change the student's library and the master. So `applyDocOp` returns no library updates when `DocOpContext.scope` is `"job"`. `scope` is required, so a caller can't leave it out and get master behaviour by accident.

## Consequences

- Cutting an entry or bullet from a job copy keeps it in About Me and on the master.
- A job tutor action that brings in a saved bullet reads the library but never writes it.
- One exception, by the student's word rather than a document edit: a skill the student says they have is saved to About Me → Skills with `save_skill`, from either tutor (JAWB-109). The student's current message must name the skill, or ask for the edit after an earlier message named it. Edits to the job copy itself still never write About Me.
