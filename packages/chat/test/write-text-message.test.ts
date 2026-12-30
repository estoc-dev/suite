import { messageSchema } from "@estoc/correspondence";
import { signedIdentitySchema } from "@estoc/identity";
import { dispatchSchema } from "@estoc/mailbox";
import { DataObject } from "@estoc/object";
import { writtenObjectSchema } from "@estoc/task";
import { assert, describe, expect, it } from "vitest";
import { deliverDispatchesOf, recordCardOf } from "../../correspondence/test/correspondents.ts";
import { readHeadName, signatures } from "../../correspondence/test/fixtures.ts";
import { linksOf } from "../../task/test/hosts.ts";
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
    const { result } = await alice.host.perform(writeTextMessage, textRequestOf(alice, bob, "hi Bob"));
    const signature = await signatures.read(
      await (await alice.queryable.store.readHead()).readObject(result.data.message.link),
    );
    expect(signature.signedIdentity.link).toBe(alice.signedIdentity.link);
    const message = new DataObject(
      await (await alice.queryable.store.readHead()).readObject(signature.signedObject),
      messageSchema,
    );
    expect(message.data.to.link).toBe(identifierOf(bob));
    expect(
      new DataObject(await (await alice.queryable.store.readHead()).readObject(message.data.body.link), textSchema)
        .data,
    ).toEqual({
      text: "hi Bob",
    });
  });

  it("commits a Written Object of the Signature and a Dispatch of it to the mailbox of the card, and sends nothing", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const { result, roots } = await alice.host.perform(writeTextMessage, textRequestOf(alice, bob, "hi Bob"));
    const [writtenObjectLink, dispatchLink, ...others] = linksOf(roots);
    expect(others).toEqual([]);
    assert.exists(writtenObjectLink);
    assert.exists(dispatchLink);
    const dispatch = new DataObject(
      await (await alice.queryable.store.readHead()).readObject(dispatchLink),
      dispatchSchema,
    );
    expect([dispatch.data.bundle.link, dispatch.data.mailbox.link]).toEqual([
      result.data.message.link,
      bob.mailbox.link,
    ]);
    const writtenObject = new DataObject(
      await (await alice.queryable.store.readHead()).readObject(writtenObjectLink),
      writtenObjectSchema,
    );
    expect(writtenObject.data.object.link).toBe(result.data.message.link);
    expect(bob.queue.take()).toEqual([]);
  });

  it("records a Dispatch by which the Text reaches the mailbox of the card once it is delivered", async () => {
    const { alice, bob } = await aliceWithContactBob();
    const { result } = await alice.host.perform(writeTextMessage, textRequestOf(alice, bob, "hi Bob"));
    await deliverDispatchesOf(alice);
    const inbound = await bob.inbox.receive(bob.queue.takeOne());
    expect(inbound?.data.bundle.link).toBe(result.data.message.link);
    const signature = await signatures.read(
      await (await bob.queryable.store.readHead()).readObject(result.data.message.link),
    );
    const { body } = new DataObject(
      await (await bob.queryable.store.readHead()).readObject(signature.signedObject),
      messageSchema,
    ).data;
    expect(
      new DataObject(await (await bob.queryable.store.readHead()).readObject(body.link), textSchema).data.text,
    ).toBe("hi Bob");
  });

  it("says that its actor takes a Signed Identity, and says no schema for whom it is to", () => {
    expect(writeTextMessage.targetSchemas).toEqual({ actor: signedIdentitySchema });
  });

  it("fails for one whose card the store holds, and neither recorded nor took in a message, and writes nothing", async () => {
    const correspondents = chatters();
    const [alice, bob] = [await correspondents.join("Alice"), await correspondents.join("Bob")];
    await alice.queryable.store.commit({ roots: [bob.card], at: 0 });
    const headName = await readHeadName(alice.queryable);
    const writing = alice.host.perform(writeTextMessage, textRequestOf(alice, bob, "hi Bob"));
    await expect(writing).rejects.toThrow(identifierOf(bob));
    expect(await readHeadName(alice.queryable)).toBe(headName);
  });
});
