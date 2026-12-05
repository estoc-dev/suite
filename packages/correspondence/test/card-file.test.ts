import { type App, type Client, listedAction, receiveBundleFile } from "@estoc/app";
import { LinkValue } from "@estoc/object";
import { peopleFunctions } from "@estoc/people";
import { arrivalFunctions } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { clientOf } from "../../app/test/fixtures.ts";
import { recordCard } from "../src/index.ts";
import { type Correspondent, Correspondents } from "./correspondents.ts";
import { contactsIn } from "./fixtures.ts";

const app: App = {
  lists: [],
  actions: [listedAction(receiveBundleFile), listedAction(recordCard)],
  triggers: [],
  functions: [...arrivalFunctions, ...peopleFunctions],
};

async function handCardOver({ card }: Correspondent, giver: Client, taker: Client): Promise<void> {
  const { result } = await taker.perform(receiveBundleFile, { file: await giver.bundleFileOf(card) });
  expect(result.data.root.link).toBe(card);
  await taker.perform(recordCard, { card: new LinkValue(card) });
}

describe("two stores whose pages each take in the bundle file of the card of the other and record its root", () => {
  it("each list the other among their contacts, by the name and the mailbox of that card", async () => {
    const correspondents = new Correspondents();
    const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
    const [alicePage, bobPage] = [clientOf(alice.store, app), clientOf(bob.store, app)];

    await handCardOver(alice, alicePage, bobPage);
    await handCardOver(bob, bobPage, alicePage);

    expect(await contactsIn(bob.store)).toEqual([
      {
        identifier: alice.signedIdentity.identity.identifier,
        card: alice.card,
        name: "Alice",
        mailbox: alice.inbox.mailbox,
      },
    ]);
    expect(await contactsIn(alice.store)).toEqual([
      { identifier: bob.signedIdentity.identity.identifier, card: bob.card, name: "Bob", mailbox: bob.inbox.mailbox },
    ]);
  });
});
