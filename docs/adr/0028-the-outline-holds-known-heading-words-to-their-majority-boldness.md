# The outline holds known heading words to the boldness of most headings

When no heading is confident (no bordered line, and no known heading word in capitals or a larger size), the outline
reads headings from the known heading words. Those words vote on boldness: if at least two vote and most of them share
one boldness, a known word in the other boldness is an entry title, not a heading. A plain known word is still a
heading. So a bold "Volunteer" under plain "Education" and "Experience" stays an entry, and a plain "Skills" next to
bold headings is still a section.

Only known heading words vote. An all-caps entry title such as "GOOGLE" is read as before, but it does not count, so a
run of them cannot outvote the real headings.

Entry joining is unchanged. Changing it would move bullets between entry ids that stored facts, suggestions and coaching
point at.

## Consequences

- An entry titled with a heading word, set in the same boldness as the headings, is still read as a section.
- A document with no known heading word, or with only one, keeps the context-free rules.
- Two plain lines in a row can still be read as one entry.
