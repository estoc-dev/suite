import { linkOf, schemaOf } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { hex } from "@scure/base";
import { expect, test } from "vitest";
import { MailboxKey } from "../src/index.ts";

// why: the vector comes from another implementation rather than from this one. The ciphertext was
// made by the HPKE of Python's cryptography package, with a random ephemeral key, for the secret
// key of 32 bytes of 1, over the file of a bundle whose CBOR was written out by hand in Python;
// another info, KEM, KDF or AEAD does not open it. The root is written to the schema of a note,
// whose bytes and those of its root schema were written the same way, and the links were checked
// against Python's hashlib.
const noteLink = "sha256:e0fd09cda0ef37e03479f7176086dcf382d757f5e259f08e689b513f3c5cedaf";
const root = `da656f663f82da656f66215820${noteLink.slice("sha256:".length)}a164746578746568656c6c6f`;
const rootLink = "sha256:14f4a53a23e1f9017f85a50f010e235befcdec40516bebe60f727776150dfe08";
const blob = new Uint8Array([0xfb, 0xff, 0xbf]);
const ciphertext =
  "dc87f21a95f912cc5968e01dda71b2a29b2916f9088afd4a8fdcc48b897fa90e6b03886199584c5dc36aa0596580b1dbf73499ca17b78230ceea028acaf7a8a4" +
  "ee08bffb5a671c5be66d95ae3079ad9be7e50dcd9bfb4e3deb9d9d5576720363c5fe70d9f45e68d4301907515b";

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
