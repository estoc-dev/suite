import { listedAction, receiveBundleFile } from "@estoc/app";
import { encodeBundle } from "@estoc/bundle";
import { identitySchema } from "@estoc/identity";
import {
  type Blob,
  Closure,
  DataObject,
  decodeBlob,
  encodeObject,
  type Link,
  LinkValue,
  type TaggedObject,
} from "@estoc/object";
import { QueryableSnapshot } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { ActionHost, recordedInbounds } from "@estoc/task";
import { assert, describe, expect, it } from "vitest";
import { appListing, clientOf, emptyQueryable, image, note, noteBlobs, noteSchema } from "../../app/test/fixtures.ts";
import { encodeObjectLinkingAnywhere } from "../../object/test/objects-linking-anywhere.ts";
import { readHeldLinks, readLinks, readRootLinks } from "../../query/test/links-read.ts";
import { readRows } from "../../query/test/read-rows.ts";
import {
  MailboxKey,
  mailboxSchema,
  objectsOpenedAt,
  openedBundleSchema,
  openSealedBundle,
  receiveCiphertext,
  recordedOpenedBundles,
  sealBundle,
  sealedBundleSchema,
  sealedBundlesToOpen,
} from "../src/index.ts";
import { MemoryNetwork } from "./memory-network.ts";
import { sealBytes } from "./sealed-bytes.ts";
import { linksOf, receiveObject, StoredPost } from "./stored-post.ts";

type SealedBundle = DataObject<typeof sealedBundleSchema>;

const letterSchema = schema("Letter", { text: string() });
const letterOf = (text: string) => encodeObject(letterSchema, { text });
const letter = letterOf("hello, Bob");
const alice = encodeObject(identitySchema, { key: decodeBlob(new TextEncoder().encode("the key of Alice")) });

const seal = async (object: TaggedObject, mailbox: DataObject<typeof mailboxSchema>) =>
  sealBundle(await Closure.readFrom(object), mailbox);

const sealLeavingOutImage = async (mailbox: DataObject<typeof mailboxSchema>) =>
  encodeObject(sealedBundleSchema, {
    mailbox,
    ciphertext: await sealBytes(
      mailbox.data.key,
      encodeBundle(
        note.link,
        noteBlobs.filter(({ link }) => link !== image.link),
      ),
    ),
  });

function openReceiver() {
  const network = new MemoryNetwork();
  const queryable = emptyQueryable();
  let now = 1000;
  const host = new ActionHost(queryable, () => now++);
  const post = new StoredPost(host, { transports: [network.transport] });
  return {
    queryable,
    host,
    openMailbox: async (key?: MailboxKey) => {
      const inbox = await post.openInbox(key ?? (await MailboxKey.generate()), network.queue().transport);
      return new DataObject(await (await queryable.store.readHead()).readObject(inbox.mailbox), mailboxSchema);
    },
    receive: async (sealedBundle: SealedBundle) => {
      const mailbox = await sealedBundle.readLinkedBlob(sealedBundle.data.mailbox.link);
      const { ciphertext } = sealedBundle.data;
      await host.perform(receiveCiphertext, encodeObject(receiveCiphertext.requestSchema, { mailbox, ciphertext }));
    },
    open: (sealedBundle: SealedBundle) =>
      host.perform(openSealedBundle, encodeObject(openSealedBundle.requestSchema, { sealedBundle })),
  };
}

describe("Open Sealed Bundle", () => {
  it("records an Opened Bundle that links to the Sealed Bundle and to the object that it opens to, and nothing else", async () => {
    const { queryable, openMailbox, receive, open } = openReceiver();
    const sealedBundle = await seal(letter, await openMailbox());
    await receive(sealedBundle);
    const rootLinksBefore = await readRootLinks(queryable);
    expect(await readHeldLinks(queryable)).not.toContain(letter.link);

    const { result, roots } = await open(sealedBundle);
    assert.exists(result.data.openedBundle);
    const { link } = result.data.openedBundle;
    expect(linksOf(roots)).toEqual([link]);
    expect(await readRootLinks(queryable)).toEqual([...rootLinksBefore, link].sort());
    expect(new DataObject(await (await queryable.store.readHead()).readObject(link), openedBundleSchema).data).toEqual({
      sealedBundle: new LinkValue(sealedBundle.link),
      object: new LinkValue(letter.link),
    });
    expect(await readHeldLinks(queryable)).toContain(letter.link);
  });

  it("records one Opened Bundle of a Sealed Bundle that is opened twice", async () => {
    const { queryable, openMailbox, receive, open } = openReceiver();
    const sealedBundle = await seal(letter, await openMailbox());
    await receive(sealedBundle);

    const { result: first } = await open(sealedBundle);
    const { result: second } = await open(sealedBundle);
    expect(second.data).toEqual(first.data);
    expect(await readLinks(queryable, recordedOpenedBundles)).toEqual([first.data.openedBundle?.link]);
  });

  async function expectNothingOpened(
    { queryable, open }: Pick<ReturnType<typeof openReceiver>, "queryable" | "open">,
    sealedBundle: SealedBundle,
  ) {
    const rootLinksBefore = await readRootLinks(queryable);
    const { result, roots } = await open(sealedBundle);
    expect(result.data).toEqual({});
    expect(roots).toEqual([]);
    expect(await readRootLinks(queryable)).toEqual(rootLinksBefore);
  }

  it("records nothing where the key of the mailbox that the Sealed Bundle names does not open it, though the key of another mailbox does", async () => {
    const receiver = openReceiver();
    const [mailbox, otherMailbox] = [await receiver.openMailbox(), await receiver.openMailbox()];
    const { ciphertext } = (await seal(letter, otherMailbox)).data;
    const misaddressed = encodeObject(sealedBundleSchema, { mailbox, ciphertext });
    await receiver.receive(misaddressed);
    await expectNothingOpened(receiver, misaddressed);
  });

  it("records nothing where the store has no Mailbox Key of the mailbox", async () => {
    const receiver = openReceiver();
    await receiver.openMailbox();
    const sealedBundle = await seal(letter, await openReceiver().openMailbox());
    await receiver.receive(sealedBundle);
    await expectNothingOpened(receiver, sealedBundle);
  });

  it("records nothing where the bundle leaves out a blob that the store does not hold, and an Opened Bundle once the store holds it", async () => {
    const receiver = openReceiver();
    const sealedBundle = await sealLeavingOutImage(await receiver.openMailbox());
    await receiver.receive(sealedBundle);
    await expectNothingOpened(receiver, sealedBundle);

    await receiveObject(receiver.host, encodeObject(noteSchema, { text: "the image by itself", image }));
    const { result } = await receiver.open(sealedBundle);
    assert.exists(result.data.openedBundle);
    expect(await readLinks(receiver.queryable, recordedOpenedBundles)).toEqual([result.data.openedBundle.link]);
  });

  it("fails for a request whose sealed bundle is not a Sealed Bundle, and records nothing", async () => {
    const { queryable, host } = openReceiver();
    const request = encodeObjectLinkingAnywhere(openSealedBundle.requestSchema, { sealedBundle: letter });
    await expect(host.perform(openSealedBundle, request)).rejects.toThrow(sealedBundleSchema.link);
    expect(await readRootLinks(queryable)).toEqual([]);
  });
});

describe("the Opened Bundle of a Sealed Bundle that Alice handed over as a file", () => {
  it("leads by its Sealed Bundle to the Inbound that is from Alice", async () => {
    const { queryable, openMailbox, open } = openReceiver();
    const sealedBundle = await seal(letter, await openMailbox());
    const file = await clientOf(emptyQueryable()).bundleFileOf(sealedBundle);
    await clientOf(queryable, appListing([], [listedAction(receiveBundleFile)])).perform(receiveBundleFile, {
      file,
      from: alice,
    });
    await open(sealedBundle);

    const inboundsOfOpenedBundles = recordedInbounds
      .rowsJoinedWhere(recordedOpenedBundles, (sides) => [sides.same("object", "sealedBundle")])
      .collectionLinkedAt("left", recordedInbounds.memberType);
    const snapshot = new QueryableSnapshot(queryable, await queryable.store.readHead());
    expect((await readRows(snapshot, inboundsOfOpenedBundles)).map(({ data }) => data)).toEqual([
      { from: new LinkValue(alice.link), object: new LinkValue(sealedBundle.link) },
    ]);
  });
});

describe("the objects opened at a mailbox", () => {
  it("are what the Sealed Bundles that name it opened to, and not those that name another mailbox of the same key", async () => {
    const { queryable, openMailbox, receive, open } = openReceiver();
    const key = await MailboxKey.generate();
    const [mailbox, otherMailbox] = [await openMailbox(key), await openMailbox(key)];
    const otherLetter = letterOf("hello at the other mailbox");
    for (const sealedBundle of [await seal(letter, mailbox), await seal(otherLetter, otherMailbox)]) {
      await receive(sealedBundle);
      await open(sealedBundle);
    }
    expect(await readLinks(queryable, objectsOpenedAt(mailbox.link))).toEqual([letter.link]);
    expect(await readLinks(queryable, objectsOpenedAt(otherMailbox.link))).toEqual([otherLetter.link]);
  });
});

describe("the Sealed Bundles to open", () => {
  const sortedLinksOf = (blobs: readonly Blob[]): Link<unknown>[] => blobs.map(({ link }) => link).sort();

  it("are those whose mailbox the store has a Mailbox Key of, until each is opened", async () => {
    const { queryable, openMailbox, receive, open } = openReceiver();
    const mailbox = await openMailbox();
    const [first, second] = [await seal(letter, mailbox), await seal(letter, mailbox)];
    const withoutKey = await seal(letter, await openReceiver().openMailbox());
    for (const sealedBundle of [first, second, withoutKey]) await receive(sealedBundle);

    expect(await readLinks(queryable, sealedBundlesToOpen)).toEqual(sortedLinksOf([first, second]));
    await open(first);
    expect(await readLinks(queryable, sealedBundlesToOpen)).toEqual([second.link]);
    await open(second);
    expect(await readLinks(queryable, sealedBundlesToOpen)).toEqual([]);
  });

  it("keep one that did not open", async () => {
    const { queryable, openMailbox, receive, open } = openReceiver();
    const sealedBundle = encodeObject(sealedBundleSchema, {
      mailbox: await openMailbox(),
      ciphertext: new Uint8Array([1, 2, 3]),
    });
    await receive(sealedBundle);
    await open(sealedBundle);
    expect(await readLinks(queryable, sealedBundlesToOpen)).toEqual([sealedBundle.link]);
  });

  it("have one that another Sealed Bundle opened to", async () => {
    const { queryable, openMailbox, receive, open } = openReceiver();
    const inner = await seal(letter, await openMailbox());
    const outer = await seal(inner, await openMailbox());
    await receive(outer);
    expect(await readLinks(queryable, sealedBundlesToOpen)).toEqual([outer.link]);
    await open(outer);
    expect(await readLinks(queryable, sealedBundlesToOpen)).toEqual([inner.link]);
  });

  it("keep one whose Opened Bundle came in from elsewhere", async () => {
    const { queryable, host, openMailbox, receive } = openReceiver();
    const sealedBundle = await seal(letter, await openMailbox());
    await receive(sealedBundle);
    await receiveObject(host, encodeObject(openedBundleSchema, { sealedBundle, object: letterOf("something else") }));
    expect(await readLinks(queryable, recordedOpenedBundles)).toEqual([]);
    expect(await readLinks(queryable, sealedBundlesToOpen)).toEqual([sealedBundle.link]);
  });
});
