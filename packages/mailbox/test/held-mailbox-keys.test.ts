import { Closure, encodeObject } from "@estoc/object";
import { schema, secretSchema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { emptyQueryable } from "../../app/test/fixtures.ts";
import { holdUnderRoot } from "../../store/test/hold-under-root.ts";
import { MailboxKey, mailboxKeySchema, readMailboxKey, sealBundle } from "../src/index.ts";
import { MemoryNetwork } from "./memory-network.ts";
import { hostAt, StoredPost } from "./stored-post.ts";

const letter = encodeObject(schema("Note", { text: string() }), { text: "hello, Bob" });

async function openReceiver() {
  const network = new MemoryNetwork();
  const queryable = emptyQueryable();
  const host = hostAt(queryable);
  const post = new StoredPost(host, { transports: [network.transport] });
  return { queryable, host, ...(await post.openInbox(await MailboxKey.generate(), network.queue().transport)) };
}

describe("a Mailbox Key that the store recorded", () => {
  it("is read as its mailbox and the key that opens what was sealed to it", async () => {
    const { host, mailbox, mailboxKey } = await openReceiver();
    const sealedBundle = await sealBundle(await Closure.readFrom(letter), mailbox);

    const read = await readMailboxKey(mailboxKey.link, await host.reading());
    expect(read.mailbox.link).toBe(mailbox.link);
    expect((await read.opener.open(sealedBundle.data.ciphertext)).root.link).toBe(letter.link);
  });

  it("is not read where its secret is not of the key that its mailbox names", async () => {
    const { queryable, host, mailbox } = await openReceiver();
    const secret = encodeObject(secretSchema, { bytes: new Uint8Array(32) });
    const wrongKey = encodeObject(mailboxKeySchema, { mailbox, secret });
    await queryable.store.commit({ roots: [wrongKey], at: 0 });
    await expect(readMailboxKey(wrongKey.link, await host.reading())).rejects.toThrow(
      `${mailbox.link} names another key than ${wrongKey.link} holds`,
    );
  });
});

describe("a Mailbox Key that only came to the store, with its Secret", () => {
  it("is not read", async () => {
    const { mailboxKey } = await openReceiver();
    const queryable = emptyQueryable();
    await holdUnderRoot(queryable.store, mailboxKey);
    await expect(readMailboxKey(mailboxKey.link, await hostAt(queryable).reading())).rejects.toThrow(
      `${mailboxKey.link} is not a Mailbox Key among the roots of the store`,
    );
  });
});
