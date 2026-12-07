import { messageSchema } from "@estoc/correspondence";
import { signedIdentitySchema } from "@estoc/identity";
import { send } from "@estoc/mailbox";
import { readObject } from "@estoc/object";
import { perform } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { recordCardOf, sendRequestOf } from "../../correspondence/test/correspondents.ts";
import { blobCountOf, signatures } from "../../correspondence/test/fixtures.ts";
import { textSchema, writeTextMessage } from "../src/index.ts";
import { chatters, identifierOf, textRequestOf } from "./chatters.ts";

async function aliceWithContactBob() {
  const correspondents = chatters();
  const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
  await recordCardOf(bob, alice);
  return { alice, bob };
}

describe("Write Text Message", () => {
  it("gives a Signature by the actor over a Message to the identifier it is asked for whose body is a Text of the text, and the mailbox of the card that the store recorded of that one", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const { result } = await perform(alice.tasks, writeTextMessage, textRequestOf(alice, bob, "hi Bob"));
    const signature = await signatures.read(result.data.message.link, alice.store);
    expect(signature.signedIdentity.link).toBe(alice.signedIdentity.link);
    const message = await readObject(alice.store, signature.object, messageSchema);
    expect(message.data.to.link).toBe(identifierOf(bob));
    expect((await readObject(alice.store, message.data.body.link, textSchema)).data).toEqual({ text: "hi Bob" });
    expect(result.data.mailbox.link).toBe(bob.inbox.mailbox);
  });

  it("commits the Signature and a Written Object of it, and sends nothing", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const { result, commits } = await perform(alice.tasks, writeTextMessage, textRequestOf(alice, bob, "hi Bob"));
    expect(commits).toHaveLength(2);
    expect(commits[0]).toBe(result.data.message.link);
    expect(bob.queue.take()).toEqual([]);
  });

  it("gives what Send of the mailbox takes as its root and mailbox, by which the Text reaches the mailbox of the card", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const { result } = await perform(alice.tasks, writeTextMessage, textRequestOf(alice, bob, "hi Bob"));
    await perform(alice.tasks, send, sendRequestOf(result.data), alice.environment);
    const delivery = await bob.inbox.receive(bob.queue.takeOne());
    expect(delivery?.bundle).toBe(result.data.message.link);
    const signature = await signatures.read(result.data.message.link, bob.store);
    const { body } = (await readObject(bob.store, signature.object, messageSchema)).data;
    expect((await readObject(bob.store, body.link, textSchema)).data.text).toBe("hi Bob");
  });

  it("says that its actor takes a Signed Identity, and says no schema for whom it is to", () => {
    expect(writeTextMessage.targetSchemas).toEqual({ actor: signedIdentitySchema });
  });

  it("fails for one whose card the store holds, and neither recorded nor took in a message, and writes nothing", async () => {
    const correspondents = chatters();
    const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
    const closure = await bob.store.closure(bob.card);
    await alice.store.commit({ roots: [bob.card], blobs: [...closure.values()] });
    const blobCount = await blobCountOf(alice.store);
    const writing = perform(alice.tasks, writeTextMessage, textRequestOf(alice, bob, "hi Bob"));
    await expect(writing).rejects.toThrow(identifierOf(bob));
    expect(await blobCountOf(alice.store)).toBe(blobCount);
  });
});
