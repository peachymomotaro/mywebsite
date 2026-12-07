# PostCard

The home page's "Latest writing" card: date, title, snippet and a "Read the latest post" link beside a 192px square image.

- **Provide:** `date` (formatted "November 28, 2026"), `title`, `snippet` (trimmed to 220 characters with an ellipsis), `url`, optional `image`.
- The image keeps `radius` corners and a hairline; under 600px it shrinks to 64px and moves above the text.
- The preview's image is a plain `border` block standing in for the post's own picture.

Source: `pages/index.js`.
