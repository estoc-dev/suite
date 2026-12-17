import { assert, describe, expect, it, onTestFinished } from "vitest";
import { type Mailboxes, MemoryMailboxes } from "../src/mailboxes.ts";
import { SqliteMailboxes } from "../src/sqlite.ts";
import { makeTemporaryPath, terms } from "./fixtures.ts";

const ciphertextOf = (fill: number, length = 4) => new Uint8Array(length).fill(fill);
const limits = { at: 1, since: 0, quotaBytes: 100 };

async function openMailboxWithKey(hexKey: string, mailboxes: Mailboxes): Promise<string> {
  await mailboxes.open({ hexKey, terms });
  return hexKey;
}

async function openInTemporaryFolder(): Promise<Mailboxes> {
  const mailboxes = new SqliteMailboxes(await makeTemporaryPath());
  onTestFinished(() => mailboxes.close());
  return mailboxes;
}

async function readQueue(mailboxes: Mailboxes, hexKey: string, since = 0): Promise<Uint8Array[]> {
  return (await mailboxes.waitingCiphertexts(hexKey, since)).map(({ ciphertext }) => ciphertext);
}

describe.each([
  { name: "a MemoryMailboxes", open: async (): Promise<Mailboxes> => new MemoryMailboxes() },
  { name: "a SqliteMailboxes", open: openInTemporaryFolder },
])("$name", ({ open }) => {
  it("keeps the terms that the mailbox of a key was first opened on, and finds it by the key", async () => {
    const mailboxes = await open();
    const first = { hexKey: "11", terms };
    const again = { hexKey: "11", terms: { ...terms, quotaBytes: 1 } };
    await Promise.all([mailboxes.open(first), mailboxes.open(again)]);
    expect(await mailboxes.mailboxWithKey("11")).toEqual(first);
    expect(await mailboxes.mailboxWithKey("22")).toBeUndefined();
  });

  it("keeps a ciphertext that waits already once, and takes none that would bring what waits over the quota", async () => {
    const mailboxes = await open();
    const hexKey = await openMailboxWithKey("11", mailboxes);
    const limitsOfEightBytes = { ...limits, quotaBytes: 8 };
    const [a, b] = [ciphertextOf(1), ciphertextOf(2)];
    for (const ciphertext of [a, a, b]) expect(await mailboxes.put(hexKey, ciphertext, limitsOfEightBytes)).toBe(true);
    expect(await mailboxes.put(hexKey, ciphertextOf(3, 1), limitsOfEightBytes)).toBe(false);
    expect(await mailboxes.put(hexKey, a, limitsOfEightBytes)).toBe(true);
    expect(await readQueue(mailboxes, hexKey)).toEqual([a, b]);
  });

  it("gives what waits the earliest first, and lets what was received before since wait no more", async () => {
    const mailboxes = await open();
    const hexKey = await openMailboxWithKey("11", mailboxes);
    const ciphertexts = [5, 3, 1, 4, 2].map((fill) => ciphertextOf(fill));
    for (const [at, ciphertext] of ciphertexts.entries()) await mailboxes.put(hexKey, ciphertext, { ...limits, at });
    expect(await readQueue(mailboxes, hexKey, 2)).toEqual(ciphertexts.slice(2));
    expect(await readQueue(mailboxes, hexKey, 0)).toEqual(ciphertexts.slice(2));
  });

  it("does not count what was received before since toward the quota", async () => {
    const mailboxes = await open();
    const hexKey = await openMailboxWithKey("11", mailboxes);
    const [a, b] = [ciphertextOf(1, 8), ciphertextOf(2, 8)];
    expect(await mailboxes.put(hexKey, a, { at: 1, since: 0, quotaBytes: 8 })).toBe(true);
    expect(await mailboxes.put(hexKey, b, { at: 2, since: 1, quotaBytes: 8 })).toBe(false);
    expect(await mailboxes.put(hexKey, b, { at: 2, since: 2, quotaBytes: 8 })).toBe(true);
    expect(await readQueue(mailboxes, hexKey)).toEqual([b]);
  });

  it("lets a ciphertext that is dropped wait no more at that mailbox alone, until it is put again, as the latest", async () => {
    const mailboxes = await open();
    const one = await openMailboxWithKey("11", mailboxes);
    const two = await openMailboxWithKey("22", mailboxes);
    const [a, b] = [ciphertextOf(1), ciphertextOf(2)];
    for (const hexKey of [one, two]) for (const ciphertext of [a, b]) await mailboxes.put(hexKey, ciphertext, limits);
    const [waitingA] = await mailboxes.waitingCiphertexts(one, 0);
    assert.exists(waitingA);
    await waitingA.drop();
    expect(await readQueue(mailboxes, one)).toEqual([b]);
    expect(await readQueue(mailboxes, two)).toEqual([a, b]);
    await mailboxes.put(one, a, limits);
    expect(await readQueue(mailboxes, one)).toEqual([b, a]);
  });

  it("lets a ciphertext wait no more at a drop given before it was put again, as the drop is of its bytes", async () => {
    const mailboxes = await open();
    const hexKey = await openMailboxWithKey("11", mailboxes);
    const [a, b] = [ciphertextOf(1), ciphertextOf(2)];
    await mailboxes.put(hexKey, a, limits);
    const [waitingA] = await mailboxes.waitingCiphertexts(hexKey, 0);
    assert.exists(waitingA);
    await waitingA.drop();
    for (const ciphertext of [b, a]) await mailboxes.put(hexKey, ciphertext, limits);
    expect(await readQueue(mailboxes, hexKey)).toEqual([b, a]);
    await waitingA.drop();
    expect(await readQueue(mailboxes, hexKey)).toEqual([b]);
  });

  it("does nothing at the drop of a ciphertext that waits no more", async () => {
    const mailboxes = await open();
    const hexKey = await openMailboxWithKey("11", mailboxes);
    const [a, b] = [ciphertextOf(1), ciphertextOf(2)];
    await mailboxes.put(hexKey, a, limits);
    const [waitingA] = await mailboxes.waitingCiphertexts(hexKey, 0);
    assert.exists(waitingA);
    await mailboxes.put(hexKey, b, { ...limits, at: 2, since: 2 });
    await waitingA.drop();
    expect(await readQueue(mailboxes, hexKey)).toEqual([b]);
  });
});
