# "I don't have a resume yet" saves the template to the server at once

Choosing to start without a resume makes the clean template the master, with build mode on (`src/lib/resumeTemplate.ts`), and saves it to the server immediately rather than waiting for autosave. The tutor builds its opening message from the server copy, so without the immediate save it would see an empty master.
