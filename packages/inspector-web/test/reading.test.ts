import { markdownBodyOf, markdownBodySchema } from "@estoc/blog";
import {
  ed25519,
  eip191,
  loadIdentity,
  type Signature,
  SoftwareSigner,
  signatureSchema,
  solanaOffchain,
} from "@estoc/identity";
import { inspect } from "@estoc/inspector";
import { AbsentBlob, Bytes, encodeObject, type Link, LinkValue, ObjectValue, objectFormat } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { bodyReading } from "../src/body-reading.ts";
import { readingOf } from "../src/reading.ts";
import { readings } from "../src/readings.ts";
import { signatureReading } from "../src/signature-reading.ts";

const readerOf = (blobs: readonly Bytes<unknown>[]) =>
  new Map<Link<unknown>, Bytes<unknown>>(blobs.map((blob) => [blob.link, blob]));

async function readingAt(blob: Bytes<unknown>, others: readonly Bytes<unknown>[] = []) {
  const reader = readerOf([blob, ...others]);
  return readingOf(await inspect(blob.link, reader), reader, readings);
}

function blobOf({ link, blobs }: Signature): Bytes<unknown> {
  const found = blobs.find((blob) => blob.link === link);
  if (found === undefined) throw new Error(`the blobs of ${link} do not hold it`);
  return found;
}

const body = markdownBodyOf("## Identity\n");
const readBody = { link: body.link, html: "<h2>Identity</h2>\n" };

const schemes = [ed25519, eip191, solanaOffchain];
const { keys, publish, signatures } = loadIdentity(schemes);
const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
const agent = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(2));
const signedIdentity = await publish(root, { agents: [agent.key], at: 1763078400000 });
const signature = await signatures.sign(body, agent, signedIdentity);

describe("the reading of what a link reads as", () => {
  it("is the body that a Markdown body reads as", async () => {
    expect(await readingAt(body, markdownBodySchema.blobs)).toEqual({
      kind: "read",
      as: bodyReading,
      value: readBody,
    });
  });

  it("is the body where the reader has no blob for the schema of the body", async () => {
    expect(await readingAt(body)).toEqual({ kind: "read", as: bodyReading, value: readBody });
  });

  it("is nothing for an object of a schema of the same title that has another field", async () => {
    const lookalike = schema("Markdown Body", { text: string(), more: string() });
    const object = encodeObject(lookalike, { text: "## Identity\n", more: "" });
    expect(await readingAt(object, lookalike.blobs)).toBeUndefined();
  });

  it("is what does not fit, for a body whose data does not fit its schema", async () => {
    const misfit = new Bytes(objectFormat.encode(new ObjectValue(markdownBodySchema.link, { text: 7 })));
    const expectedReading = {
      kind: "unread",
      as: bodyReading,
      error: new Error("the data does not fit its schema: #/text: not a string"),
    };
    expect(await readingAt(misfit, markdownBodySchema.blobs)).toEqual(expectedReading);
    expect(await readingAt(misfit)).toEqual(expectedReading);
  });

  it("is nothing for bytes that are not an object, and for a link with no blob", async () => {
    expect(await readingAt(new Bytes(Uint8Array.of(0, 10, 255)))).toBeUndefined();
    const reader = readerOf([]);
    expect(await readingOf(await inspect(body.link, reader), reader, readings)).toBeUndefined();
  });

  it.each(schemes)(
    "is the signature with who signed, by which key and over which object, where a $name key signed it",
    async (scheme) => {
      const root = SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(1));
      const agent = SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(2));
      const signedIdentity = await publish(root, { agents: [agent.key], at: 1763078400000 });
      const signature = await signatures.sign(body, agent, signedIdentity);
      expect(await readingAt(blobOf(signature), signedIdentity.blobs)).toMatchObject({
        kind: "read",
        as: signatureReading,
        value: {
          link: signature.link,
          signedIdentity: { identity: { identifier: keys.encode(root.key).link } },
          key: { link: keys.encode(agent.key).link },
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

  it("is the link the reader gives no blob for, for a signature whose signed identity it lacks", async () => {
    const reading = await readingAt(blobOf(signature));
    expect(reading).toMatchObject({ kind: "unread", as: signatureReading, error: { link: signedIdentity.link } });
    expect(reading).toHaveProperty("error", expect.any(AbsentBlob));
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
});
