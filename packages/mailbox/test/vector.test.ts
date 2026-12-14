import { Bytes, UntypedObject } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { hex } from "@scure/base";
import { expect, test } from "vitest";
import { MailboxKey } from "../src/index.ts";

// why: the vector comes from another implementation rather than from this one. The ciphertext was
// made by the HPKE of Python's cryptography package, with a random ephemeral key, for the secret
// key of 32 bytes of 1, over the file of a bundle whose CBOR was written out by hand in Python;
// another info, KEM, KDF or AEAD does not open it. The root is written to the schema of a note,
// whose bytes were written the same way, and the links were checked against Python's hashlib.
const noteLink = "sha256:ba6f1f19d6766beb21b9e37fe2d5093e0ab881f9ac47c207a10d8f72aee3cbaa";
const root = `da656f663f82da656f66215820${noteLink.slice("sha256:".length)}a164746578746568656c6c6f`;
const rootLink = "sha256:783a20ffcf417231efaab803c6d479316350ed731e73306b78450362dabbe6ce";
const blob = new Bytes(new Uint8Array([0xfb, 0xff, 0xbf]));
const ciphertext =
  "d05bf86441436b97c583011b9175b901c03b289fec108f4bd998be35914a8d6bc4342b2eae576c2126680f6672d8478aac49f775c46d763d6ecf164cca3fa080" +
  "4999c4d615ee17ee9294b760f9f8599259c4dc058046d5ff2474c7c0136965b0f826fa0444ca28ab445550834e";

const key = await MailboxKey.fromSecretKey(new Uint8Array(32).fill(1));

test("a ciphertext made elsewhere opens with that key to a bundle of a root and a blob", async () => {
  const bundle = await key.open(hex.decode(ciphertext));
  expect(hex.encode(bundle.root.bytes)).toBe(root);
  expect(bundle.link).toBe(rootLink);
  expect(bundle.get(blob.link)).toEqual(blob);
  expect([...bundle.blobs()]).toEqual([bundle.root, blob]);
});

test("the root of that bundle is written to the schema of a note as this suite writes it", async () => {
  const bundle = await key.open(hex.decode(ciphertext));
  expect(new UntypedObject(bundle.root).descriptor).toBe(noteLink);
  expect(schema("Note", { text: string() }).link).toBe(noteLink);
});
