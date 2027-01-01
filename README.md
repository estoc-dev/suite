# estoc-dev/suite

Estoc is built offline-first. An identity is generated on the device, data
lives on the device, and objects are signed and verified there with no
network. Reaching other people is a layer added on top.

An object is data bound to the schema it is written to and named by the
hash of its bytes. A program reads an object with the schema it expects,
and refuses it unless its data fits. What a schema cannot say, such as
whether a signature verifies, is left to verifiers: each works it out from
the object and the objects it links to.

What one program asks of another, and what the other answers, is a bundle:
an object as the root, and blobs carried with it. The same bundle can go
over HTTP, through a mailbox, or as a file.

The Estoc Object Format is specified in
[docs/object-format.md](docs/object-format.md), and schemas in
[docs/schema.md](docs/schema.md).

## Development

One pnpm workspace, with the packages under `packages/`.
What a package does is said by its code and shown in its tests. A comment
says only what the code cannot, such as why a choice was made.

```bash
pnpm install
pnpm --filter @estoc/explorer-web exec playwright install --only-shell chromium
pnpm check && pnpm typecheck && pnpm test
```

The tests of the pages open them in Chromium, which the second
line installs once.

`pnpm test` leaves out the test projects named `integration`, which run a
page against a carrier started as a process of its own and take
the longest. `pnpm test:all` runs them as well, as CI does.

Biome formats and lints the code; `pnpm fix` applies what it can.
