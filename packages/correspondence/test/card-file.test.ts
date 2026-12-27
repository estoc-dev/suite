import { type App, type Client, listedAction, receiveBundleFile } from "@estoc/app";
import { signatureSchema } from "@estoc/identity";
import { DataObject } from "@estoc/object";
import { peopleFunctions } from "@estoc/people";
import { describe, expect, it } from "vitest";
import { clientOf } from "../../app/test/fixtures.ts";
import { recordCard } from "../src/index.ts";
import { Correspondents } from "./correspondents.ts";
import { contactsIn } from "./fixtures.ts";

const app: App = {
  lists: [],
  actions: [listedAction(receiveBundleFile), listedAction(recordCard)],
  triggers: [],
  functions: peopleFunctions,
};

async function recordCardInFile(file: Uint8Array, page: Client): Promise<void> {
  const { result } = await page.perform(receiveBundleFile, { file });
  const card = new DataObject(await result.readLinkedObject(result.data.root.link), signatureSchema);
  await page.perform(recordCard, { card });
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
        identifier: alice.signedIdentity.identity.identifier,
        card: alice.card.link,
        name: "Alice",
        mailbox: alice.inbox.mailbox,
        at: expect.any(Number),
      },
    ]);
    expect(await contactsIn(alice.queryable)).toEqual([
      {
        identifier: bob.signedIdentity.identity.identifier,
        card: bob.card.link,
        name: "Bob",
        mailbox: bob.inbox.mailbox,
        at: expect.any(Number),
      },
    ]);
  });
});
