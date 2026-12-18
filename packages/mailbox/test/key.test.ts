import { encodeBundle } from "@estoc/bundle";
import { Blob, encodeObject } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { Aes128Gcm, CipherSuite, DhkemX25519HkdfSha256, HkdfSha256 } from "@hpke/core";
import { describe, expect, it } from "vitest";
import { MailboxKey, MailboxPublicKey } from "../src/index.ts";

const utf8 = (text: string) => new TextEncoder().encode(text);
const bob = await MailboxKey.fromSecretKey(new Uint8Array(32).fill(2));
const carol = await MailboxKey.fromSecretKey(new Uint8Array(32).fill(3));
const note = schema("Note", { text: string() });
const root = encodeObject(note, { text: "hello" });
const blob = new Blob(utf8("blob"));
const bobPublicKey = await MailboxPublicKey.decode(bob.publicKey);
const ciphertext = await bobPublicKey.seal(root.link, [root, blob]);

// why: a public key seals a bundle alone, so what is not one is sealed by HPKE itself, as another sender may.
async function sealBytesToBob(plaintext: Uint8Array): Promise<Uint8Array> {
  const suite = new CipherSuite({ kem: new DhkemX25519HkdfSha256(), kdf: new HkdfSha256(), aead: new Aes128Gcm() });
  const recipientPublicKey = await suite.kem.deserializePublicKey(bob.publicKey);
  const { enc, ct } = await suite.seal({ recipientPublicKey, info: utf8("Estoc Message") }, plaintext);
  return new Uint8Array([...new Uint8Array(enc), ...new Uint8Array(ct)]);
}

describe("a mailbox key", () => {
  it("opens what was sealed to it to the bundle inside, as many times as it arrives", async () => {
    for (const bundle of [await bob.open(ciphertext), await bob.open(ciphertext)]) {
      expect(bundle.link).toBe(root.link);
      expect(bundle.get(blob.link)).toEqual(blob);
    }
  });

  it("does not open what was sealed to another key", async () => {
    await expect(carol.open(ciphertext)).rejects.toThrow(/does not open with this key/);
  });

  it.each([
    ["the first byte of enc", 0],
    ["the last byte of enc", 31],
    ["the first byte of the ciphertext", 32],
    ["the last byte of the tag", ciphertext.length - 1],
  ])("does not open a ciphertext with %s changed", async (_, offset) => {
    const changedCiphertext = ciphertext.map((byte, i) => (i === offset ? byte ^ 1 : byte));
    await expect(bob.open(changedCiphertext)).rejects.toThrow(/does not open with this key/);
  });

  it.each([0, 31, 32 + 15])("does not open a ciphertext cut to %i bytes", async (length) => {
    await expect(bob.open(ciphertext.subarray(0, length))).rejects.toThrow(/does not open with this key/);
  });

  it("refuses what opens but is not a bundle", async () => {
    await expect(bob.open(await sealBytesToBob(utf8('{"blobs":[],"entry":"ZQ"}')))).rejects.toThrow(
      /not a CBOR sequence/,
    );
    const withoutRoot = encodeBundle(root.link, [root, blob]).subarray(root.bytes.length);
    await expect(bob.open(await sealBytesToBob(withoutRoot))).rejects.toThrow(/the root of a bundle is an object/);
    const cut = encodeBundle(root.link, [root, blob]).subarray(0, -1);
    await expect(bob.open(await sealBytesToBob(cut))).rejects.toThrow();
  });

  it("tells whether a public key is its own", () => {
    expect(bob.hasPublicKey(bob.publicKey)).toBe(true);
    expect(bob.hasPublicKey(carol.publicKey)).toBe(false);
    expect(bob.hasPublicKey(bob.publicKey.subarray(0, 31))).toBe(false);
  });

  it("is not made from a secret key of 31 bytes", async () => {
    await expect(MailboxKey.fromSecretKey(new Uint8Array(31))).rejects.toThrow();
  });
});

describe("a mailbox public key", () => {
  it("is not decoded from 31 bytes", async () => {
    await expect(MailboxPublicKey.decode(bob.publicKey.subarray(0, 31))).rejects.toThrow();
  });
});

describe("a challenge sealed to a mailbox key", () => {
  const origin = "https://carrier.example";

  it("opens with that key, at the origin that sealed it, to what answers it, which no other challenge takes", async () => {
    const sealedChallenge = await bobPublicKey.sealChallenge(origin);
    const nonce = await bob.openChallenge(sealedChallenge.challenge, origin);
    expect(sealedChallenge.isAnsweredBy(nonce)).toBe(true);
    expect((await bobPublicKey.sealChallenge(origin)).isAnsweredBy(nonce)).toBe(false);
  });

  it("rejects a changed, shortened or empty nonce", async () => {
    const sealedChallenge = await bobPublicKey.sealChallenge(origin);
    const nonce = await bob.openChallenge(sealedChallenge.challenge, origin);
    expect(sealedChallenge.isAnsweredBy(nonce.map((byte, offset) => (offset === 0 ? byte ^ 1 : byte)))).toBe(false);
    expect(sealedChallenge.isAnsweredBy(nonce.subarray(1))).toBe(false);
    expect(sealedChallenge.isAnsweredBy(new Uint8Array())).toBe(false);
  });

  it("does not open with another key, nor at another origin", async () => {
    const { challenge } = await bobPublicKey.sealChallenge(origin);
    await expect(carol.openChallenge(challenge, origin)).rejects.toThrow(/does not open with this key/);
    await expect(bob.openChallenge(challenge, "https://other.example")).rejects.toThrow(/does not open with this key/);
  });

  it("is no message, and a message is no challenge", async () => {
    const { challenge } = await bobPublicKey.sealChallenge(origin);
    await expect(bob.open(challenge)).rejects.toThrow(/does not open with this key/);
    await expect(bob.openChallenge(ciphertext, origin)).rejects.toThrow(/does not open with this key/);
  });
});
