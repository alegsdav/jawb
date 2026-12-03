# Job posting text is rendered as plain text

A posting is untrusted third-party content. `src/components/job/PostingView.tsx` renders it as plain text, turning bare URLs into links, and never renders HTML from the posting.
