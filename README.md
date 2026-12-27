# estoc-dev/suite

Estoc rebuilt from the offline-first end. An identity is generated on the
device, data lives on the device, and documents are signed and verified
there with no network. Reaching other people is a layer added on top:
DIDComm is one transport that can attach later, not the shape of the core.

## Data and semantics

Estoc does not own the data it reads. An object is data bound to the
schema it is written to and named by the hash of its bytes. Anyone can
write one, to any schema, and what it means is up to whoever reads it.
Estoc is one reader among others: an application written elsewhere can
read Estoc's objects its own way, and Estoc can read the application's.

A program reads an object with the schema it expects, and refuses it
unless its data fits. What a schema cannot say, such as whether a
signature verifies, is left to verifiers: each works it out from the
object and the objects it links to, and gives a value, such as a
`Signature`, that only it can make.

What one program asks of another in objects, and what the other answers,
is a bundle: an object as the root, and blobs carried with it. Who asks is
whoever stands behind the root, read with the same verifiers as any
object, so neither side rests on a session or a credential. The same bundle
can go over HTTP, through a mailbox, or as a file.

A mailbox at a carrier is opened and picked up at by its key, not by an
object. Opening one posts the bytes of the public key, and posting them
again leaves the mailbox as it is. Picking up rests on a connection: the key
of a mailbox does not sign, so whoever picks up shows that they hold it by
opening what the carrier seals to it, and that shows it for that connection
alone.

A signature does not say when it was made, and whoever holds a bundle can
send it again. So a request made in an object either does no harm when it
comes again, or the object holds what makes it fresh, such as a nonce.

## Packages

The substrate turns bytes into values with a link and a schema, and
carries and keeps blobs. It is shared, as a file format is: the Estoc
Object Format is CBOR, which any CBOR decoder reads, deterministic where a
schema reads it as fields, and it gives no meaning and no reader an
advantage. It is specified in [docs/object-format.md](docs/object-format.md).
Schemas are specified in [docs/schema.md](docs/schema.md).

- `@estoc/object`: the Estoc Object Format, in CBOR, and over it objects
  and schemas. A schema is an object of a title and fields,
  written to the text "Estoc Schema", and what fits a schema is checked
  here.
- `@estoc/schema`: the functions that the packages below write their
  schemas with.
- `@estoc/collection`: a collection of blobs, and a closed one: its roots
  with every blob that links lead to from them.
- `@estoc/bundle`: blobs carried together in one file, with one object as
  the way in, as they travel between programs.
- `@estoc/store`: the blobs that come to a user and those they write,
  kept on their device, with the Records of what their programs said and
  the Secrets, which they keep to themselves, among them.
- `@estoc/query`: rows of the blobs of a store, written as queries to
  read at a snapshot, and the functions that give rows of a blob.
- `@estoc/table`: a queryable that reads those queries in SQL, from
  tables of the rows that functions give, kept beside the store.
- `@estoc/task`: what a program reads of a store at one time and what it
  writes of that, as tasks and the actions a user performs; with what
  receives a bundle from elsewhere and tells when it came.
- `@estoc/inspector`: what a link reads as by what the blob says of
  itself, with no schema in hand: its fields, the schema it names and the
  links in its data; with the views in React that show it on a page.
- `@estoc/inspector-web`: a page that opens a bundle and shows what the
  inspector reads of its blobs, from the root along the links.
- `@estoc/channel`: a channel that carries whole messages between two
  ends, over a port or to a worker, and the calls made over one: one end
  makes a call of a kind, and the other answers it with a result or with
  why it failed. What a channel is carried over gives its messages as
  they come, and the channel keeps them for its receiver.
- `@estoc/websocket`: a channel over a WebSocket, in a page or under
  Node, and under Node the channels that an HTTP server serves, one for
  each WebSocket it is asked to open.
- `@estoc/app`: what an application gives of itself, as its lists, its
  actions, its triggers and the functions that the rows they read name,
  and a runtime that holds a store and answers the calls of the pages of
  the application over a channel: the lists it has, a page of one, a
  blob by its link, the actions it performs, and one of them performed
  on a request. A page asks with the list or the action that the
  application gave. A worker of the page opens the runtime on a store
  that the browser keeps for the site.
- `@estoc/explorer`: the application that lists what a store holds, with
  the lists and the actions of the semantics below. It runs under Node,
  on a store in files, or in a worker of the page.
- `@estoc/explorer-web`: the pages that the explorer gives. One shows a
  list as a table with a column for each field of the schema its rows are
  written to, a page at a time. Another shows a blob: the schema it
  names, its fields, what the pages read it as, and a link to follow for
  each link it holds. An action has a page with a form of the fields of
  its request schema, which has the explorer perform it and shows the
  result and what was committed.
- `@estoc/palette`: the colors the pages share, named by role, each with a
  light and a dark value. How each is used is in
  [docs/design.md](docs/design.md).

Semantics carry meaning. Estoc writes them, and they do nothing that a
semantics written elsewhere could not.

- `@estoc/identity`: keys in their schemes, an identity written as an
  object that names its root key and signed by that key, which signs for
  it itself or through the agents it lists, and the signatures made for it.
- `@estoc/people`: the people of the identity versions a store holds, who
  say which version of an identity is current and whether a signature made
  for it is honored.
- `@estoc/lineage`: versions strung into a series by anyone, as a chain
  of nodes that each carry the link of one version and name the node
  before, with no authority over what comes next. The schemas of a
  format's versions are strung the same way, and an object of any version
  is read as the same shape.
- `@estoc/blog`: a post, with its title and date, that links to its body,
  and bodies written to a schema for each format, such as Markdown, which a
  program reads as HTML by the schema a body names.
- `@estoc/mailbox`: where messages to someone can be sent, sealed to the
  receiver's key, and the records of what came in and went out.
- `@estoc/carrier`: a service that keeps messages for receivers
  who are not online, at mailboxes that it opens for anyone, each for a
  public key, and hands them over to whoever holds the secret key.

## Development

One pnpm workspace; packages go under `packages/` as they are written.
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

`pnpm verify` runs all that CI runs on the commit checked out, in a worktree
of its own that it installs and then removes. It adds the result to `runs.log`
in the main checkout, which the worktrees share. A commit that has passed is
not run again.

Biome formats and lints the code; `pnpm fix` applies what it can.
