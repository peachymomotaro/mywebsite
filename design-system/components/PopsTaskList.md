# PopsTaskList

The scannable task list: a heading with filters over hairline-ruled rows, each with an ink title, plain-language meta on the right and an optional muted second line.

- **Provide:** tasks with `title`, a meta sentence ("Personal, 3 days ago"), an optional sub-line, and whether a decision is waiting.
- Titles are `text` (`a.pops-plain`), red only on hover. The one red thing in a row is the "decision waiting" flag.
- This is the only POps list with hairline rules. Empty state: "Nothing here."

Source: `components/pops/TaskTable.tsx`, `app/pops/pops.css`.
