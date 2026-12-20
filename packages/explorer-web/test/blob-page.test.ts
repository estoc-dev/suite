import { encodeMarkdownBody, markdownBodySchema } from "@estoc/blog";
import { ed25519, eip191, loadIdentity, SoftwareSigner, signatureSchema, solanaOffchain } from "@estoc/identity";
import { AbsentBlob, Blob, encodeObject, LinkValue, ObjectValue, objectFormat } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { readClosureBlobs } from "../../identity/test/fixtures.ts";
import { readBlobPage } from "../src/blob-page.ts";
import { bodyReading } from "../src/body-reading.tsx";
import { signatureReading } from "../src/signature-reading.tsx";
import { readerOf } from "./fixtures.ts";

const readingAt = async (blob: Blob, others: readonly Blob[] = []) =>
  (await readBlobPage(readerOf(blob, ...others), blob.link)).reading;

const body = encodeMarkdownBody("## Identity\n");

/**
 * - why: the blobs are compared in any order, as the order the reader is walked in says nothing of what is reached.
 * - why: a closure read of a reader holds each object as one that reads from that reader, so a blob is told by its bytes.
 */
async function expectFramedBody(blob: Blob, others: readonly Blob[]): Promise<void> {
  const reading = await readingAt(blob, others);
  expect(reading).toEqual({
    kind: "read",
    as: bodyReading,
    value: {
      link: blob.link,
      blobs: expect.arrayContaining(
        [blob, ...others].map(({ link, bytes }) => expect.objectContaining({ link, bytes })),
      ),
    },
  });
  expect(reading).toHaveProperty("value.blobs.length", others.length + 1);
}

const schemes = [ed25519, eip191, solanaOffchain];
const { keys, publish, signatures } = loadIdentity(schemes);
const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
const agent = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(2));
const signedIdentity = await publish(root, { agents: [agent.publicKey], at: 1763078400000 });
const signature = await signatures.sign(body, agent, signedIdentity);

describe("the page of a blob", () => {
  it("holds what the reader gives for the link, read as an object where it is one", async () => {
    const reader = readerOf(body, ...markdownBodySchema.blobs);
    expect((await readBlobPage(reader, body.link)).inspection).toEqual(body);
  });

  it("holds no reading for bytes that are not an object, and for a link with no blob", async () => {
    const blob = new Blob(Uint8Array.of(0, 10, 255));
    expect(await readBlobPage(readerOf(blob), blob.link)).toEqual({
      inspection: blob,
      reading: undefined,
    });
    expect(await readBlobPage(readerOf(), body.link)).toEqual({
      inspection: new AbsentBlob(body.link),
      reading: undefined,
    });
  });
});

describe("the reading of a blob", () => {
  it("is a Markdown body left to its frame, with its closure", async () => {
    await expectFramedBody(body, markdownBodySchema.blobs);
  });

  it("is none for an object of a schema of the same title that has another field", async () => {
    const lookalike = schema("Markdown Body", { text: string(), more: string() });
    const object = encodeObject(lookalike, { text: "## Identity\n", more: "" });
    expect(await readingAt(object, lookalike.blobs)).toBeUndefined();
  });

  it("is left to its frame, for a body whose data does not fit its schema", async () => {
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
    expect(
      await readingAt(signature.object, [
        ...(await readClosureBlobs(signature.object)),
        ...(await readClosureBlobs(later.object)),
      ]),
    ).toMatchObject({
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
