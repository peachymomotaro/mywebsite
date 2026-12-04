<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Design system

Before building or restyling any UI, read `design-system/README.md`. It sets the colours, type, spacing, voice and component rules for the site and POps, and points to `design-system/tokens.json` and the per-component guides in `design-system/components/`. Inside `app/pops/`, also follow `app/pops/DESIGN.md`. Pages with their own palette (Summit, the Bayes game, Reading River and the others listed there) keep it scoped to their own root class.
