# PopsMore

The quiet "+" disclosure that holds POps's secondary tools: adding a task, redirecting or deleting one, reading a prompt, older evidence, settings detail.

- **Provide:** a short summary naming what is inside ("Add task", "Redirect work", "Delete task", "Read the prompt", "Evidence from before migration"), and the tool itself.
- Summary is 0.9rem `muted`, prefixed "+ " and "− " when open; `text` on hover. Content sits 10px below.
- In a row of controls (`.pops-work-controls`) an opened disclosure takes the full width.
- Keep primary actions out of it. A destructive action inside one says what it removes first ("This permanently removes the task and its history.").

Source: `app/pops/pops.css` (`details.pops-more`), `components/pops/WorkViews.tsx`.
