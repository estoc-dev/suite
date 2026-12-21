import { encodeMarkdownBody, markdownBodySchema } from "@estoc/blog";
import { ed25519, eip191, loadIdentity, SoftwareSigner, signatureSchema, solanaOffchain } from "@estoc/identity";
import {
  Blob,
  Closure,
  encodeObject,
  type Link,
  LinkValue,
  ObjectValue,
  objectFormat,
  TaggedObject,
} from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { assert, describe, expect, it } from "vitest";
import { readClosureBlobs } from "../../identity/test/fixtures.ts";
import { bodyReading } from "../src/body-reading.ts";
import { readingOf } from "../src/reading.ts";
import { readings } from "../src/readings.ts";
import { signatureReading } from "../src/signature-reading.ts";

const readerOf = (blobs: readonly Blob[]) => new Map<Link<unknown>, Blob>(blobs.map((blob) => [blob.link, blob]));

const readingAt = (blob: Blob, others: readonly Blob[] = []) => {
  const object = new TaggedObject(blob);
  return readingOf(new TaggedObject(object, new Closure(object, others)), readings);
};

/** why: the links are compared in any order, as the order a closure is walked in says nothing of what is reached. */
async function expectFramedBody(blob: Blob, others: readonly Blob[]): Promise<void> {
  const reading = await readingAt(blob, others);
  assert(reading?.kind === "read");
  expect(reading.as).toBe(bodyReading);
  const framedBody = reading.value;
  assert.instanceOf(framedBody, TaggedObject);
  expect(framedBody.link).toBe(blob.link);
  expect([...(await Closure.readFrom(framedBody)).blobs.keys()].sort()).toEqual(
    [blob, ...others].map(({ link }) => link).sort(),
  );
}

const body = encodeMarkdownBody("## Identity\n");

const schemes = [ed25519, eip191, solanaOffchain];
const { keys, publish, signatures } = loadIdentity(schemes);
const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
const agent = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(2));
const signedIdentity = await publish(root, { agents: [agent.publicKey], at: 1763078400000 });
const signature = await signatures.sign(body, agent, signedIdentity);

describe("the reading of an object", () => {
  it("is the closure of a Markdown body, for its frame to read", async () => {
    await expectFramedBody(body, markdownBodySchema.blobs);
  });

  it("is nothing for an object of a schema of the same title that has another field", async () => {
    const lookalike = schema("Markdown Body", { text: string(), more: string() });
    const object = encodeObject(lookalike, { text: "## Identity\n", more: "" });
    expect(await readingAt(object, lookalike.blobs)).toBeUndefined();
  });

  it("leaves a body whose data does not fit its schema for its frame to read, with its closure", async () => {
    const misfit = new Blob(objectFormat.encode(new ObjectValue(markdownBodySchema.link, { text: 7 })));
    await expectFramedBody(misfit, markdownBodySchema.blobs);
  });

  it.each(schemes)(
    "is the signature with who signed, by which key and over which object, where a $name key signed it",
    async (scheme) => {
      const root = SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(1));
      const agent = SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(2));
      const signedIdentity = await publish(root, { agents: [agent.publicKey], at: 1763078400000 });
      const signature = await signatures.sign(body, agent, signedIdentity);
      expect(await readingAt(signature.object, await readClosureBlobs(signature.object))).toMatchObject({
        kind: "read",
        as: signatureReading,
        value: {
          link: signature.link,
          signedIdentity: { identity: { identifier: keys.encode(root.publicKey).link } },
          key: { link: keys.encode(agent.publicKey).link },
          signedObject: body.link,
        },
      });
    },
  );

  it("is the signature where the reader gives a later identity version that does not list its key", async () => {
    const later = await publish(root, { prior: signedIdentity, at: 1763164800000 });
    const reader = readerOf([...(await readClosureBlobs(signature.object)), ...(await readClosureBlobs(later.object))]);
    expect(await readingOf(new TaggedObject(signature.object, reader), readings)).toMatchObject({
      kind: "read",
      as: signatureReading,
      value: { link: signature.link },
    });
  });

  it("is that the signature does not verify, for one whose bytes are altered", async () => {
    const bytes = signature.signature.map((byte, index) => (index === 1 ? byte ^ 1 : byte));
    const altered = encodeObject(signatureSchema, {
      signedIdentity: new LinkValue(signedIdentity.link),
      object: new LinkValue(signature.signedObject),
      signature: bytes,
    });
    expect(await readingAt(altered, await readClosureBlobs(signature.object))).toEqual({
      kind: "unread",
      as: signatureReading,
      error: new Error(`the signature does not verify for ${body.link}`),
    });
  });
});
