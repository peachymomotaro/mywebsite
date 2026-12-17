# PopsField

Form fields in POps: a small muted label above a `bg-elevated` field with a hairline and `radius-control` corners, and inline checkboxes.

- **Provide:** a label in sentence case and a field; use `.pops-inline` to put a field and its button on one line (the field grows from 240px).
- Fields are 0.95rem in the body serif; code fields switch to `--font-mono` at 0.8rem.
- Checkbox labels (`label.pops-check`) are `text`, not muted.
- In POps v2 work forms (`.pops-work-form`) each label wraps its field ("Objective", "Finished when", "Next agent action"); the field is a block up to 38rem wide, and the submit button sits 4px below the last field. Errors show under it in `accent`.

Source: `app/pops/pops.css`, `components/pops/WorkForm.tsx`.
