# Peter Curry design system

Read this before building or restyling any page on petercurry.org or in POps. It is the house style extracted from the code: `styles/globals.css` is the source of truth for values, `design-system/tokens.json` lists every token with a usage note, and `design-system/components/` has one guideline file per component. POps has its own stricter contract on top of this one in `app/pops/DESIGN.md`. The browsable version, with live swatches and previews, is the "Peter Curry" design-system artifact: https://claude.ai/artifact/Vp3Red5gfbfJYtSxL7Wkq2

When you change a token or a component's styles, update the CSS first, then the matching entry here.

Peter Curry's site is a quiet reading room: a stone-coloured ground, a dark ink, one serif for everything you read, and a single red that only ever means "you can act on this". It covers the public site (home, blog, projects, podcasts, contact) and POps, the private task tool that lives inside it and inherits the same tokens.

## Content fundamentals

- **Write in the first person, warmly and plainly.** The site is Peter talking: "I’m Peter Curry.", "If you'd like to talk to me, get in touch. I love a chat!", "A selection of shows I’ve produced and edited." Short sentences, no marketing voice, no superlatives.
- **Sentence case everywhere**: page titles, section headings, buttons, labels ("Latest writing", "Blog Updates" is the one title-cased exception in the source, so don't copy it).
- **Titles are plain nouns**: "Projects", "Podcasts", "Contact". Browser titles read `Page — Peter Curry`.
- **Buttons and links say what they do**: "Email me", "Read the latest post", "Send answer", "Copy task prompt", "Delete permanently". No decorative arrows after links.
- **Metadata is a sentence, not a chain.** Write "Active, last touched 5 days ago", never `Active · 5d`. A few POps v2 strings still use " · " (the project picker, suggestion counts); don't copy them.
- **No emoji.** Curly apostrophes (’) in prose.
- **POps empty states are short and literal**: "No questions waiting for you.", "No tasks awaiting agent work."

## Visual foundations

### Colour

- Paint every page on `bg`. Raise a surface (a card, a field, a panel) with `bg-elevated`; never put one elevated panel inside another.
- Set all titles and body copy in `text`. Secondary information (lead paragraphs, dates, meta, footer) is `muted`.
- `accent` is the only hue. Use it for links, outline buttons, disclosure toggles, errors and progress fills. Never for decoration, labels or headings. In POps, task titles in lists are `text`, not red.
- Hover on any accent text goes to `accent-muted`.
- Separate with `border` hairlines only where rows are scanned (the header, the footer, card edges, list rows). Elsewhere separate with space.
- Text on an `accent` or `text` fill (a hovered button, an active segment) is `bg`.
- `danger` is reserved for a confirmed, irreversible delete in POps; reversible actions (archive) stay ordinary.
- Dark mode is the same idea at night: switch with `data-theme="dark"` on `<html>`, or let `prefers-color-scheme` decide when no attribute is set. The header toggle stores the choice in `localStorage` under `theme`.

### Type

- One family, `--font-serif` (Literata), for everything readable: headings, body, buttons, fields. Use `--font-mono` (Fira Code) only for literal code: API paths, JSON, prompts.
- Site scale: `display` 2.6rem title, `heading` 1.6rem, `subheading` 1.2rem, `lead` 1.2rem muted, `body` 1.08rem at line-height 1.7 with 0.01em tracking. Headings are weight 600; nothing is bolder.
- POps scale is tighter: `pops-title` 2rem/1.2, `pops-section` 1.15rem/600, `pops-body` 1rem/1.6, `pops-meta` 0.86rem muted.
- No all-caps or letter-spaced labels. The one exception in the source, `label-caps` in blog-update threads, stays where it is.
- Under 600px the page title drops to 2.1rem.

### Space and layout

- Site pages are one `content-width` (720px) column, centred, with `gutter` (24px) side padding; `content-width-wide` (900px) for pages that ask for it. The header spans up to `header-width`.
- Content starts `main-top` (48px) below the header and ends `main-bottom` (72px) above the footer.
- Rhythm: `section` (40px) above an h2, `subsection` (28px) above an h3, `stack` (18px) between paragraphs and cards.
- Cards pad `card-pad-y` × `card-pad-x` (18px × 20px).
- POps is one `pops-width` (760px) column: `main-top` (48px) before a section, 12px under its heading, 6–10px between list items. Secondary tools sit behind a quiet "+" disclosure.
- Under 900px the header stops being sticky and the nav stacks; under 600px grids go to one column.

### Shape, depth and motion

- Site cards and images use `radius` (12px); buttons and the theme toggle are pills (`radius-pill`).
- POps is flatter and squarer: `radius-panel` (10px) panels, `radius-control` (6px) fields and buttons.
- Site cards carry the one `shadow`. POps uses none.
- Motion is limited to 0.2s ease colour and background transitions on hover (120ms in POps), and a 1px press on POps buttons. Nothing animates on load.

### States

- Focus: every focusable element gets a 2px solid `focus` outline at 3px offset.
- Links: `accent`; in running text (`main p a`, `main li a`) also underlined, 1px thick, 0.14em offset. POps links underline only on hover.
- Current page in the nav: full opacity and an underline 5px below.
- Outline buttons fill with `accent` on hover; quick-link cards invert to `text` on hover; POps primary buttons go from `text` to `accent`.

## Iconography

The site has no icon set, logo or favicon of its own. The wordmark is the name "Peter Curry" set in `nav-title`; it is the home link, so it reads in `accent`. Disclosures use the plain glyphs "+" and "−", either bare (POps) or in a 30px `border`-ringed circle in `accent` (blog updates). Don't add an icon library or emoji; if a mark is ever needed, set the name in type.

## Self-contained pages

Some pages deliberately carry their own palette and must not leak into these tokens: Summit (colours after Friedrich's *Wanderer above the Sea of Fog*, Cormorant and EB Garamond), the Bayesian optimisation game (a dark navy board with a gold optimum), Max Danger, Complexity Lab, AI Warnings, Preference Cascades and Reading River. When you build one of those, scope its colours to its own root class as the source does; everywhere else use this system.

## Not synced

- Fonts: Literata and Fira Code are loaded from Google Fonts through `next/font`; no font files are committed, so none are stored here.
- Components are plain CSS classes, not a component library, so the component guides here describe CSS classes in `styles/globals.css` and `app/pops/pops.css`; the artifact shows static previews of them.
- Not built as guides: the media lightbox, the podcast show card and episode list, story cards, the Reading River project panels and contact box, the Bayesian game's controls, and POps's history log, proposals, quiz marker and delete dialog. Their classes are still in the source stylesheets.
- Unused POps styles: `pops.css` still defines the pre-v2 decision panel, "decision waiting" flag, task-list header and filters, mode switch and checklist, but no page renders them. Don't build on them.
- Skipped values: page-specific palettes listed above; the stray literals `#fffdf8`, `#f8f5ef`, `#e5e0d6`, `#a32d27`, `#4b4b4b`, `#1b4e7b`, `#141414` in page scripts.
