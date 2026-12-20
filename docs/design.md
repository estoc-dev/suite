# Design

The pages of the suite share one set of tokens, `@estoc/palette`. A page
imports `@estoc/palette/palette.css` and takes its colors, type, spacing and
corners from the tokens there, chosen by the role of what is drawn. A page
defines no colors, font sizes, line heights, spacing or radii of its own.
What belongs to the layout of one page alone, such as the width of a
sidebar or the height of a header, is written in that page, and so are the
widths of lines and outlines and the radius of a pill.

The palette is copper and verdigris on one cool ground. Verdigris is the one
accent; warm color is kept for what is yours, what is waiting and what has
gone wrong.

`pnpm --filter @estoc/palette dev` serves a page that shows every token and
the pairings below in both schemes.

## Surfaces

- `--ground` is the page. A region sunk into a surface, such as a code
  block, a table header or the hover of a row, takes `--ground` as well.
- `--surface` is a card, a panel, a bar or a field.
- `--line` divides and frames; `--line-strong` outlines a control: a field,
  or a button that is not filled.

The surfaces share the cool tint of the ground and differ from it mainly in
lightness, so they read as one material and color stays free to mean
something.

## Text

`--ink` is text. `--ink-soft` is text that supports it: counts, labels,
dates, sizes. Softer text is a token and not opacity, so it keeps its
contrast on every surface. For the same reason a page that is reading keeps
what it shows at full contrast. When a navigation keeps the current view on
screen until the next one is ready, a message that it is reading stays in
view as well.

## Verdigris

`--accent` marks what can be acted on and what is live: a link, a main
button, the focus ring, a drop target, an identity. Text and icons on an
accent fill use `--on-accent`.

Each form, and each group of actions taken on its own, has at most one main
button, filled with `--accent`. Where the choices weigh the same, none of
them is filled. A button that is not filled is drawn on `--surface` and
outlined with `--line-strong`, as a field is.

`--accent-wash` is the ground of what is selected or what has arrived: the
current row of a list, the peer a conversation is with, a drop target that
something is held over.

## Warm color

Warm color means one of three things, and a warm color on anything else is
read as one of them.

- What is yours: `--copper-wash`, such as the messages you sent.
- What is waiting: `--attention`, on `--attention-wash` where it needs a
  ground, such as a page still being read.
- What has gone wrong: `--alarm`, for an error, a failed verification or a
  problem with a value.

Selection is not yours in this sense: a selected row takes `--accent-wash`,
not copper.

## Color is one cue

What a color says, the page also says another way. A message you sent sits
on the right as well as on copper; an error states what went wrong as well
as being drawn in `--alarm`. A link is underlined, apart from the links of a
navigation bar, whose place says what they are. The current row of a list
is marked by more than its ground, such as a word or its weight, and a drop
target whose ground changes while something is held over it changes its
outline as well.

The values of an object are told apart by notation, not by hue. A string is
shown with its quotes in `--ink`, bytes as hex in `--ink-soft` after their
size, and a link as a link. A hue for each kind of value would compete with
the accent and with the warm colors.

## Type

Text is set in `--font-body`; a hash, a key, a value of an object and code
are set in `--font-mono` at `--text-mono`. The sizes are named by role:

- `--text-body` is text, and the size of the root of every page.
- `--text-small` is text that supports it: a note under a form, a problem,
  the label of a field, a count.
- `--text-label` is the smallest: the header of a table, a mark such as
  "current", the time of a message, a button that is not the point of its
  row.
- `--text-section` heads a part of a page, and `--text-title` heads the
  page.

Body text has `--leading-body`; a heading has `--leading-heading`, since
its lines are fewer and larger. Weight follows the role as well: 400 for
text, 500 for a button and for the current item of a navigation, 600 for a
heading, a name and a field of an object.

## Space

Spacing is chosen from one scale, `--space-1` to `--space-7` (4, 8, 12, 16,
24, 32 and 48px), and the padding that recurs is named:

- `--inset-control` pads a button or a field; `--inset-control-small` pads
  a button set in `--text-label`.
- `--inset-row` pads a row of a table or a list inside a card.
- `--inset-card` pads a card, and the parts of a card that are not rows.
- `--inset-page` is the margin of a page, beside its header and around its
  content.

A row and a card share their horizontal inset, so the text of a row lines
up with the text of the card around it. Things that belong together sit
closer than things that do not: the label of a field is a step from its
field, and the field is further from the next one.

## Shape

`--radius-control` rounds a control, and anything small set inside a card,
such as a code block or a value. `--radius-card` rounds a card, a message
and a panel. A mark that holds a single word is a pill, with a radius of
999px.

Surfaces are told apart by lightness and by `--line`, not by shadow.

## Width

`--measure` is the longest line of reading text, such as a note, a message
or the body of a post; it is set in `ch` so it follows the size of the
text. `--width-form` holds a form of a field or two, and `--width-page`
holds a page of cards and tables.

A page narrower than 640px stacks what sits side by side. The breakpoint is
written in the page, since a custom property is not read inside `@media`.

## Light and dark

Each color token holds a light and a dark value, and a page follows the
scheme of the system. A page that needs a color for one scheme alone needs a
new token instead, with a value for each.

Text tokens reach a contrast of 4.5:1 (WCAG 2 AA) on the surfaces they are
used on, in both schemes, and that counts a wash laid on a surface, such as
an error inside a message you sent. A new token, or an existing one on a new
ground, is checked against that before it is used.
