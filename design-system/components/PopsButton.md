# PopsButton

POps's buttons: a solid ink primary that turns red on hover, a quiet outline secondary, a muted text-link button, and a destructive fill for confirmed deletes.

- **Provide:** a label that says what it does ("Create task", "Send answer", "Copy task prompt", "Delete pipeline").
- Primary: `text` fill, `bg` label, `radius-control`, 0.9rem, 5px × 14px; presses down 1px.
- `.pops-secondary` for the second choice, `.pops-link-button` for minor actions in rows, `.pops-danger` only inside the confirm-delete dialog for pipelines; deleting a task uses a secondary "Delete permanently" inside a PopsMore that first says what it removes.
- One primary per block. Use these only inside `.pops`.

Source: `app/pops/pops.css`.
