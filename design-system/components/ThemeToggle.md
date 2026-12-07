# ThemeToggle

A pill button that switches light and dark and names the mode it will switch to ("Dark mode" / "Light mode").

- **Provide:** nothing. It sets `data-theme` on `<html>`, stores `theme` in `localStorage`, and on first load follows `prefers-color-scheme`.
- `bg-elevated` fill, `border` edge, `radius-pill`, 0.95rem. Inside POps it loses its pill and becomes a muted text link.
- `aria-pressed` is true in dark mode.

Source: `components/ThemeToggle.js`.
