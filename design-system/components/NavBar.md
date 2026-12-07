# NavBar

The site header: the name on the left as the only wordmark, four links and the theme toggle on the right, over a `border` hairline.

- **Provide:** nothing; the links are fixed (Blog, Projects, Podcasts, Contact) and the current one gets `aria-current="page"`.
- Wrap it in `header.site-header > .container`; the header is sticky on wide screens and static under 900px, where the links wrap under the name.
- Links are `text` at 85% opacity, `accent` on hover; the current page is full opacity and underlined 5px below.
- Don't add a logo, icons or a call-to-action button here.

Source: `components/NavBar.js`, `components/Layout.js`.
