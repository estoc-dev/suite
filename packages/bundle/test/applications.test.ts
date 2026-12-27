import {
  type Blob,
  DataObject,
  ExtendedScope,
  emptyScope,
  encodeObject,
  type Link,
  Reference,
  readObject,
  schemaRoot,
  type TaggedObject,
} from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { type Bundle, decodeBundle, encodeBundle } from "../src/index.ts";

const handOver = (root: Link<unknown>, blobs: Blob[]) => decodeBundle(encodeBundle(root, blobs));

const card = schema("Card", { mailbox: link(), name: link() });
const contact = schema("Contact", { displayName: link(), inbox: link() });
const mailbox = schema("Mailbox", { url: string() });
const name = schema("Name", { name: string() });

// why: an application holds the schemas it reads by, which a bundle may leave out.
const heldSchemas = new ExtendedScope(emptyScope, [card, contact, mailbox, name, schemaRoot]);

type Card = { readonly mailbox: Reference<unknown>; readonly name: Reference<unknown> };

function cardOf(root: TaggedObject): Card {
  switch (root.type) {
    case card.link: {
      const { data } = new DataObject(root, card);
      return { mailbox: data.mailbox, name: data.name };
    }
    case contact.link: {
      const { data } = new DataObject(root, contact);
      return { mailbox: data.inbox, name: data.displayName };
    }
    default:
      throw new Error("the root is not a card");
  }
}

async function readCard(bundle: Bundle) {
  const cardRead = cardOf(await bundle.readRootOver(heldSchemas));
  return {
    mailbox: new DataObject(await readObject(cardRead.mailbox), mailbox).data,
    name: new DataObject(await readObject(cardRead.name), name).data.name,
  };
}

describe("a card", () => {
  const inbox = encodeObject(mailbox, { url: "https://mail.example/alice" });
  const nameObject = encodeObject(name, { name: "Alice" });
  const alicesCard = { mailbox: { url: "https://mail.example/alice" }, name: "Alice" };

  it("reads as the mailbox and the name it links to", async () => {
    const root = encodeObject(card, { mailbox: Reference.fromBlob(inbox), name: Reference.fromBlob(nameObject) });
    expect(await readCard(handOver(root.link, [root, inbox, nameObject]))).toEqual(alicesCard);
  });

  it("written by another application to its own schema reads as the same card", async () => {
    const root = encodeObject(contact, {
      displayName: Reference.fromBlob(nameObject),
      inbox: Reference.fromBlob(inbox),
    });
    expect(await readCard(handOver(root.link, [root, inbox, nameObject]))).toEqual(alicesCard);
  });

  it("is not read from a bundle whose root is of another schema", async () => {
    await expect(readCard(handOver(inbox.link, [inbox]))).rejects.toThrow(/not a card/);
  });
});
