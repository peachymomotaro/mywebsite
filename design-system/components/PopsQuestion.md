# PopsQuestion

The block that asks the owner something an agent can't decide: the question as a heading, its context, any evidence links, then one button per option and, when allowed, a free-text answer.

- **Provide:** a task whose `question` has `text`, optional `context`, `options` (labels) and `allowText`; optional `summary` and `evidence` links (`{title, url}`).
- **Heading:** the question as an h3 at 1.16rem. Context follows as a paragraph that keeps its line breaks; the task summary is `muted`.
- **Evidence:** a plain bulleted list of links (20px indent, 6px above and 10px below), opening in a new tab.
- **Options:** each is its own one-button form in a wrapping row (`.pops-work-buttons`, 8px × 16px gaps). The first option is the primary ink button; the rest are `pops-secondary`. Labels are the answers themselves ("Ship it", "Wait a week").
- **Free text:** "Your answer" textarea with a "Send answer" button, secondary when there are also option buttons.
- **Errors** appear under the button in `accent` (`.pops-error`, `role="alert"`). When an answer hands work to an agent, the form shows "Task prompt ready." with a "Copy task prompt" button and a "Read the prompt" PopsMore.
- Used in PopsWorkList rows and on the task page. One question per task; don't stack several.

Source: `components/pops/WorkViews.tsx` (`Question`, `Evidence`), `components/pops/WorkForm.tsx`, `app/pops/pops.css` (`.pops-work-question`, `.pops-work-evidence`, `.pops-work-buttons`).
