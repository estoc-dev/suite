import { encodeMarkdownBody, markdownBodySchema } from "@estoc/blog";
import {
  ed25519,
  eip191,
  loadIdentity,
  type Signature,
  SoftwareSigner,
  signatureSchema,
  solanaOffchain,
} from "@estoc/identity";
import { AbsentBlob, Blob, encodeObject, LinkValue, ObjectValue, objectFormat } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { readBlobPage } from "../src/blob-page.ts";
import { bodyReading } from "../src/body-reading.tsx";
import { signatureReading } from "../src/signature-reading.tsx";
import { readerOf } from "./fixtures.ts";

const readingAt = async (blob: Blob, others: readonly Blob[] = []) =>
  (await readBlobPage(readerOf(blob, ...others), blob.link)).reading;

function blobOf({ link, blobs }: Signature): Blob {
  const found = blobs.find((blob) => blob.link === link);
  if (found === undefined) throw new Error(`the blobs of ${link} do not hold it`);
  return found;
}

const body = encodeMarkdownBody("## Identity\n");

/** why: the blobs are compared in any order, as the order the reader is walked in says nothing of what is reached. */
async function expectFramedBody(blob: Blob, others: readonly Blob[], framedBlobs: Blob[]): Promise<void> {
  const reading = await readingAt(blob, others);
  expect(reading).toEqual({
    kind: "read",
    as: bodyReading,
    value: { link: blob.link, blobs: expect.arrayContaining(framedBlobs) },
  });
  expect(reading).toHaveProperty("value.blobs.length", framedBlobs.length);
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
  it("is a Markdown body left to its frame, with the blobs the reader gives of what the body reaches", async () => {
    await expectFramedBody(body, markdownBodySchema.blobs, [body, ...markdownBodySchema.blobs]);
  });

  it("is the body with no blob of its schema, where the reader gives none", async () => {
    await expectFramedBody(body, [], [body]);
  });

  it("is none for an object of a schema of the same title that has another field", async () => {
    const lookalike = schema("Markdown Body", { text: string(), more: string() });
    const object = encodeObject(lookalike, { text: "## Identity\n", more: "" });
    expect(await readingAt(object, lookalike.blobs)).toBeUndefined();
  });

  it("is left to its frame, for a body whose data does not fit its schema", async () => {
    const misfit = new Blob(objectFormat.encode(new ObjectValue(markdownBodySchema.link, { text: 7 })));
    await expectFramedBody(misfit, [], [misfit]);
  });

  it.each(schemes)(
    "is the signature with who signed, by which key and over which object, where a $name key signed it",
    async (scheme) => {
      const root = SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(1));
      const agent = SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(2));
      const signedIdentity = await publish(root, { agents: [agent.publicKey], at: 1763078400000 });
      const signature = await signatures.sign(body, agent, signedIdentity);
      expect(await readingAt(blobOf(signature), signedIdentity.blobs)).toMatchObject({
        kind: "read",
        as: signatureReading,
        value: {
          link: signature.link,
          signedIdentity: { identity: { identifier: keys.encode(root.publicKey).link } },
          key: { link: keys.encode(agent.publicKey).link },
          object: body.link,
        },
      });
    },
  );

  it("is the signature where the reader gives a later identity version that does not list its key", async () => {
    const later = await publish(root, { prior: signedIdentity, at: 1763164800000 });
    expect(await readingAt(blobOf(signature), [...signedIdentity.blobs, ...later.blobs])).toMatchObject({
      kind: "read",
      as: signatureReading,
      value: { link: signature.link },
    });
  });

  it("is that the signature does not verify, for one whose bytes are altered", async () => {
    const bytes = signature.signature.map((byte, index) => (index === 1 ? byte ^ 1 : byte));
    const altered = encodeObject(signatureSchema, {
      signedIdentity: new LinkValue(signedIdentity.link),
      object: new LinkValue(signature.object),
      signature: bytes,
    });
    expect(await readingAt(altered, signedIdentity.blobs)).toEqual({
      kind: "unread",
      as: signatureReading,
      error: new Error(`the signature does not verify for ${body.link}`),
    });
  });

  it("is the link the reader gives no blob for, for a signature whose signed identity it lacks", async () => {
    const stranger = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(3));
    const unheldIdentity = await publish(stranger, { at: 1763078400000 });
    const unheldSignature = await signatures.sign(body, stranger, unheldIdentity);
    const reading = await readingAt(blobOf(unheldSignature));
    expect(reading).toMatchObject({ kind: "unread", as: signatureReading, error: { link: unheldIdentity.link } });
    expect(reading).toHaveProperty("error", expect.any(AbsentBlob));
  });
});
