# Design

The pages of the suite share one palette, `@estoc/palette`. A page imports
`@estoc/palette/palette.css` and colors what it draws with the tokens there,
chosen by the role of what is drawn. A page defines no colors of its own.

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

## Light and dark

Each token holds a light and a dark value, and a page follows the scheme of
the system. A page that needs a color for one scheme alone needs a new token
instead, with a value for each.

Text tokens reach a contrast of 4.5:1 (WCAG 2 AA) on the surfaces they are
used on, in both schemes, and that counts a wash laid on a surface, such as
an error inside a message you sent. A new token, or an existing one on a new
ground, is checked against that before it is used.
