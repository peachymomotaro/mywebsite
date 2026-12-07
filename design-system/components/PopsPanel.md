# PopsPanel

The flat `bg-elevated` panel (10px corners, no border, no shadow) that sets apart the one thing on a page that needs the owner. Today that is "Suggested by agents" on the pipelines page.

- **Provide:** a section heading that says something ("Suggested by agents"), an optional muted one-line explanation, then a `pops-list` of rows.
- Inside the panel the list rows drop their hairlines and pad 8px.
- One panel per page at most; never nest a panel in another, and don't use it for ordinary content.
- The old "Needs you" block and decision panel were removed in POps v2. Their `.pops-decision` styles remain in `pops.css` but nothing renders them, so don't build on them; questions now use PopsQuestion.

Source: `app/pops/(app)/pipelines/page.tsx`, `app/pops/pops.css` (`.pops-attention`).
