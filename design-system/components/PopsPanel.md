# PopsPanel

The flat `bg-elevated` panel (10px corners, no border, no shadow) that marks the few things needing the owner: the "Needs you" block and an open decision.

- **Provide:** a section heading that says something ("Needs you"), then rows or a question with options and one primary button.
- Rows inside drop their hairlines. A decision shows its question at 1.15rem, the recommendation in muted italic.
- Never nest a panel in another, and don't use it for ordinary content.

Source: `components/pops/Attention.tsx`, `app/pops/pops.css` (`.pops-attention`, `.pops-decision`).
