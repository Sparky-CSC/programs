# Digital Program System: style guide

This is the look every screen of the app follows: the patron viewer (`index.html`), the Program Manager (`admin.html`) and the flip book maker. The tokens live in `assets/base.css`. Change them there, not per page.

## Idea

A theatre at house-lights-down. Patrons read programs in a dark room, so the default is dark and quiet. Light mode is "house lights up".

- **Velvet** (plum) is the room: backgrounds and surfaces.
- **Curtain red** is structure: the top bar, the selected tab, the line under a section.
- **Brass** is for action: the primary button, links, focus rings. One brass button per screen area.

## Colour

| Token | Dark | Light | Use |
|---|---|---|---|
| `--bg` | `#1c1119` | `#efebef` | Page |
| `--surface` | `#2a1a24` | `#ffffff` | Panels, cards, dialogs |
| `--surface-2` | `#35212d` | `#f5f1f4` | Fieldsets, quiet buttons |
| `--line` | `#3d2834` | `#ddd3da` | Borders, dividers |
| `--text` | `#f2e7da` | `#24161f` | Body text |
| `--dim` | `#b9a7a6` | `#6f5d68` | Labels, hints, meta |
| `--accent` (brass) | `#d6a841` | `#9a6d0e` | Primary action, links, focus |
| `--accent-ink` | `#231407` | `#fff8ea` | Text on brass |
| `--curtain` / `--curtain-deep` | `#a12b3b` / `#7a1f2c` | `#9e2737` / `#7a1f2c` | Top bar, selected tab |
| `--danger` / `--ok` | `#e07474` / `#7cc495` | same | Errors, success, delete |

Event, type and department colours (`--ev`, `--dc`) come from the data. They colour that event's ticket stub, tabs and department card edge, and nothing else.

No gradients for decoration. The only gradients are the ticket punch mask and the flip book page shading, which imitate paper.

## Type

- **Display:** Gloock (serif). Page titles, event titles, panel and fieldset headings, the brand. Weight 400 only.
- **Text:** Instrument Sans. Everything else. 400, 500, 600.
- Sentence case for headings, labels, buttons and menu items. No uppercase labels, no wide letter-spacing.

## Shape

| Token | Value | Use |
|---|---|---|
| `--radius` | 14px | Panels, cards, dialogs |
| `--radius-ctl` | 10px | Buttons, inputs, tabs, chips, toast |
| `--radius-sm` | 6px | File-type tags, thumbnails, logos |
| fully round | 999px | Status pills and badges only, plus round icon buttons |

Shadows mark real elevation only: dialogs, the icon picker, a page being dragged, the sign preview. Panels and cards sit flat.

## Signature element

The **ticket stub** (`.ticket` in `base.css`): a card with a coloured stub on the left, a dashed tear line and punched notches. It is used for patron event cards and manager event rows. Don't reuse it for anything else.

## Controls

- Buttons: text labels that say what happens ("Upload file", "Make a flip book", "Publish changes"). No emoji, no ＋ or arrow prefixes.
- Icon-only buttons are allowed only in the patron header (share, dim, light/dark) and for small remove (×) controls. They use inline SVG or ×, and always have an `aria-label`.
- Touch targets: 40px tall by default, 44px on touch screens.
- Focus: 2px brass outline, never removed.

## Icons and emoji

Emoji appear only as **content people choose**: event, type and department icons, which patrons see on the ticket stub. Interface text, buttons, headings and status messages carry no emoji. File types show as small text tags (PDF, Word, Images, Book, Link, Text).

## Writing

- Short, plain sentences. Say what happened and what to do next.
- No em dashes. Use a period, a comma, a colon or parentheses.
- No exclamation marks on routine messages ("Picture added. Publish to show it.").
- Empty states say why it's empty and what fills it.

## Motion

Hover and focus transitions only (≤ .15s), the flip book page turn, and the indeterminate upload bar. Nothing loops for decoration. `prefers-reduced-motion` turns all of it off.
