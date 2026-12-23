import { messageSchema, sendMessage } from "@estoc/correspondence";
import { signedIdentitySchema } from "@estoc/identity";
import { DataObject, encodeObject } from "@estoc/object";
import { perform } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { recordCardOf } from "../../correspondence/test/correspondents.ts";
import { revisionOf, signatures } from "../../correspondence/test/fixtures.ts";
import { textSchema, writeTextMessage } from "../src/index.ts";
import { chatters, identifierOf, textRequestOf } from "./chatters.ts";

async function aliceWithContactBob() {
  const correspondents = chatters();
  const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
  await recordCardOf(bob, alice);
  return { alice, bob };
}

describe("Write Text Message", () => {
  it("gives a Signature by the actor over a Message to the identifier it is asked for whose body is a Text of the text", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const { result } = await perform(alice.tasks, writeTextMessage, textRequestOf(alice, bob, "hi Bob"));
    const signature = await signatures.read(
      await (await alice.queryable.store.snapshot()).readObject(result.data.message.link),
      await alice.queryable.store.snapshot(),
    );
    expect(signature.signedIdentity.link).toBe(alice.signedIdentity.link);
    const message = new DataObject(
      await (await alice.queryable.store.snapshot()).readObject(signature.signedObject),
      messageSchema,
    );
    expect(message.data.to.link).toBe(identifierOf(bob));
    expect(
      new DataObject(await (await alice.queryable.store.snapshot()).readObject(message.data.body.link), textSchema)
        .data,
    ).toEqual({
      text: "hi Bob",
    });
  });

  it("commits the Signature and a Written Object of it, and sends nothing", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const { result, commits } = await perform(alice.tasks, writeTextMessage, textRequestOf(alice, bob, "hi Bob"));
    expect(commits).toHaveLength(2);
    expect(commits[0]).toBe(result.data.message.link);
    expect(bob.queue.take()).toEqual([]);
  });

  it("gives what Send Message takes, by which the Text reaches the mailbox of the card", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const { result } = await perform(alice.tasks, writeTextMessage, textRequestOf(alice, bob, "hi Bob"));
    await perform(
      alice.tasks,
      sendMessage.boundTo(alice.environment),
      encodeObject(sendMessage.requestSchema, result.data),
    );
    const delivery = await bob.inbox.receive(bob.queue.takeOne());
    expect(delivery?.bundle).toBe(result.data.message.link);
    const signature = await signatures.read(
      await (await bob.queryable.store.snapshot()).readObject(result.data.message.link),
      await bob.queryable.store.snapshot(),
    );
    const { body } = new DataObject(
      await (await bob.queryable.store.snapshot()).readObject(signature.signedObject),
      messageSchema,
    ).data;
    expect(
      new DataObject(await (await bob.queryable.store.snapshot()).readObject(body.link), textSchema).data.text,
    ).toBe("hi Bob");
  });

  it("says that its actor takes a Signed Identity, and says no schema for whom it is to", () => {
    expect(writeTextMessage.targetSchemas).toEqual({ actor: signedIdentitySchema });
  });

  it("fails for one whose card the store holds, and neither recorded nor took in a message, and writes nothing", async () => {
    const correspondents = chatters();
    const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
    await alice.queryable.store.commit({ roots: [bob.card] });
    const revision = await revisionOf(alice.queryable);
    const writing = perform(alice.tasks, writeTextMessage, textRequestOf(alice, bob, "hi Bob"));
    await expect(writing).rejects.toThrow(identifierOf(bob));
    expect(await revisionOf(alice.queryable)).toBe(revision);
  });
});
