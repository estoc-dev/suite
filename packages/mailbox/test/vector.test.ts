import { linkOf, schemaOf } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { hex } from "@scure/base";
import { expect, test } from "vitest";
import { MailboxKey } from "../src/index.ts";

// why: the vector comes from another implementation rather than from this one. The ciphertext was
// made by the HPKE of Python's cryptography package, with a random ephemeral key, for the secret
// key of 32 bytes of 1, over the file of a bundle whose CBOR was written out by hand in Python;
// another info, KEM, KDF or AEAD does not open it. The root is written to the schema of a note,
// whose bytes were written the same way, and the links were checked against Python's hashlib.
const noteLink = "sha256:9a248dc6df62200da2e44b0b74d0bd0ff4815810e2f77ac72d05a14cdc9b8304";
const root = `da656f663f82da656f66215820${noteLink.slice("sha256:".length)}a164746578746568656c6c6f`;
const rootLink = "sha256:9b7ce551dbd146a6ca0dd43e4cffd4b60b790f861625f539cfcaa681fcb8e0ec";
const blob = new Uint8Array([0xfb, 0xff, 0xbf]);
const ciphertext =
  "0fcd881378952a112f9a7f4ed3bd8b35975d93c3ef674add2cefc9cb2f17780fde03e643fd1c4900c3f5f6e0953574371a5fb4e4518a8b0d02ea2244a1734976" +
  "96418dea8a03881a744a22ed255c56c45732d27cf3a74d9109714ecad8e7fc8ac548f39664e97bd51c5f433555";

const key = await MailboxKey.fromSecretKey(new Uint8Array(32).fill(1));

test("a ciphertext made elsewhere opens with that key to a bundle of a root and a blob", async () => {
  const bundle = await key.open(hex.decode(ciphertext));
  expect(hex.encode(bundle.root)).toBe(root);
  expect(bundle.link).toBe(rootLink);
  expect(bundle.get(linkOf(blob))).toEqual(blob);
  expect([...bundle.blobs()]).toEqual([bundle.root, blob]);
});

test("the root of that bundle is written to the schema of a note as this suite writes it", async () => {
  const bundle = await key.open(hex.decode(ciphertext));
  expect(schemaOf(bundle.root)).toBe(noteLink);
  expect(schema("Note", { text: string() }).link).toBe(noteLink);
});
