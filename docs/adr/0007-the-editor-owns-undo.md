# The editor owns undo

Undo for a resume document lives in the editor's own history. The master resume page and the job page hold the document as plain state with no undo stack of their own, so an edit is never undone twice or out of order.
