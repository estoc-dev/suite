import { type App, type Client, listedAction, receiveBundleFile } from "@estoc/app";
import { type Identity, signatureSchema } from "@estoc/identity";
import { DataObject, encodeObject } from "@estoc/object";
import { peopleServices } from "@estoc/people";
import { QueryableSnapshot } from "@estoc/query";
import { type InboundData, inboundSchema, objectsReceivedFrom } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { clientOf } from "../../app/test/fixtures.ts";
import { contactSchema } from "../src/index.ts";
import { signedCardsAmong } from "../src/signed-cards.ts";
import { Correspondents } from "./correspondents.ts";
import { contactsIn } from "./fixtures.ts";

const app: App = {
  lists: [],
  actions: [listedAction(receiveBundleFile)],
  triggers: [],
  services: peopleServices,
  pageRootSchemas: [contactSchema],
};

async function recordCardInFile(file: Uint8Array, page: Client, giver?: Identity): Promise<InboundData> {
  const { result } = await page.perform(
    receiveBundleFile,
    giver === undefined ? { file } : { file, from: giver.object },
  );
  const card = new DataObject(await result.readLinkedObject(result.data.root.link), signatureSchema);
  await page.writeRoot(encodeObject(contactSchema, { card }));
  return new DataObject(await result.readLinkedObject(result.data.inbound.link), inboundSchema).data;
}

describe("two stores whose pages each take in the bundle file of the card of the other and record its root", () => {
  it("each list the other among their contacts, by the name and the mailbox of that card", async () => {
    const correspondents = new Correspondents();
    const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
    const [alicePage, bobPage] = [clientOf(alice.queryable, app), clientOf(bob.queryable, app)];

    await recordCardInFile(await alicePage.bundleFileOf(await alicePage.readObject(alice.card.link)), bobPage);
    await recordCardInFile(await bobPage.bundleFileOf(await bobPage.readObject(bob.card.link)), alicePage);

    expect(await contactsIn(bob.queryable)).toEqual([
      {
        identity: alice.identity.link,
        card: alice.card.link,
        name: "Alice",
        mailbox: alice.mailbox.link,
        at: expect.any(Number),
      },
    ]);
    expect(await contactsIn(alice.queryable)).toEqual([
      {
        identity: bob.identity.link,
        card: bob.card.link,
        name: "Bob",
        mailbox: bob.mailbox.link,
        at: expect.any(Number),
      },
    ]);
  });
});

describe("a store whose page takes in from Bob the bundle file of the card that Alice signed and records its root", () => {
  async function takeCardFromBob() {
    const correspondents = new Correspondents();
    const [alice, bob, carol] = [
      await correspondents.join("Alice"),
      await correspondents.join("Bob"),
      await correspondents.join("Carol"),
    ];
    const [alicePage, bobPage, carolPage] = [
      clientOf(alice.queryable, app),
      clientOf(bob.queryable, app),
      clientOf(carol.queryable, app),
    ];

    const fileOfAlice = await alicePage.bundleFileOf(await alicePage.readObject(alice.card.link));
    await recordCardInFile(fileOfAlice, bobPage, alice.identity);
    const fileOfBob = await bobPage.bundleFileOf(await bobPage.readObject(alice.card.link));
    const inbound = await recordCardInFile(fileOfBob, carolPage, bob.identity);
    return { alice, bob, carol, inbound };
  }

  it("records Bob as the one the file came from, and lists Alice among its contacts by the signature of the card", async () => {
    const { alice, bob, carol, inbound } = await takeCardFromBob();

    expect(inbound.from?.link).toBe(bob.identity.link);
    expect(await contactsIn(carol.queryable)).toEqual([
      {
        identity: alice.identity.link,
        card: alice.card.link,
        name: "Alice",
        mailbox: alice.mailbox.link,
        at: expect.any(Number),
      },
    ]);
  });

  it("reads the card among the objects received from Bob, as one that Alice signed, and no card among those received from Alice", async () => {
    const { alice, bob, carol } = await takeCardFromBob();
    const reads = new QueryableSnapshot(carol.queryable, await carol.queryable.store.readHead());
    const readCardsReceivedFrom = async ({ link }: Identity) =>
      Array.from(await reads.bind(signedCardsAmong(objectsReceivedFrom(link))).readRoots(), ({ data }) => ({
        identity: data.identity.link,
        signature: data.signature.link,
        name: data.name,
      }));

    expect(await readCardsReceivedFrom(bob.identity)).toEqual([
      { identity: alice.identity.link, signature: alice.card.link, name: "Alice" },
    ]);
    expect(await readCardsReceivedFrom(alice.identity)).toEqual([]);
  });
});
