import { encodeMarkdownBody, markdownBodySchema, postSchema } from "@estoc/blog";
import { ed25519, eip191, loadIdentity, SoftwareSigner, signatureSchema, solanaOffchain } from "@estoc/identity";
import {
  type Blob,
  Closure,
  DecodedObject,
  decodeBlob,
  ExtendedScope,
  encodeObject,
  ObjectValue,
  objectFormat,
  PlainBlob,
  Reference,
  readObject,
  type Scope,
  schemaRoot,
  TaggedObject,
} from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { assert, describe, expect, it } from "vitest";
import { readClosureBlobs } from "../../identity/test/fixtures.ts";
import { bodyRenderer } from "../src/body-renderer.tsx";
import { postRenderer } from "../src/post-renderer.tsx";
import { readRendering } from "../src/rendering.ts";
import { signatureRenderer } from "../src/signature-renderer.tsx";
import { objectWithBlobs } from "./fixtures.ts";

const noBlobs: Scope = { get: async () => undefined };

const readingOf = async (object: TaggedObject, ...blobs: readonly Blob[]) =>
  (await readRendering(objectWithBlobs(object, ...blobs))).reading;

const body = encodeMarkdownBody("## Identity\n");

async function expectFramedBody(object: TaggedObject): Promise<void> {
  const blobs = new Closure(object, [markdownBodySchema, schemaRoot]);
  let isClosed = false;
  const source: Scope = {
    async get(link) {
      if (isClosed) throw new Error("the source is closed");
      return blobs.get(link);
    },
  };
  const { reading } = await readRendering(new TaggedObject(object, source));
  assert(reading?.kind === "read");
  expect(reading.renderer).toBe(bodyRenderer);
  const framedBody = reading.value;
  assert.instanceOf(framedBody, TaggedObject);
  expect(framedBody.link).toBe(object.link);
  isClosed = true;
  expect(new Set((await Closure.readFrom(framedBody)).blobs.keys())).toEqual(
    new Set([object, markdownBodySchema, schemaRoot].map(({ link }) => link)),
  );
}

const schemes = [ed25519, eip191, solanaOffchain];
const { identities, keys, signatures, signedIdentities } = loadIdentity(schemes);
const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
const agent = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(2));
const identity = identities.encode(root.publicKey, { agents: [agent.publicKey], at: 1763078400000 });
const signedIdentity = await signedIdentities.sign(identity, root);
const signature = await signatures.sign(body, agent, signedIdentity);

describe("the rendering of a blob", () => {
  it("holds the blob, read as an object where it is one", async () => {
    const { inspection } = await readRendering(objectWithBlobs(body, markdownBodySchema, schemaRoot));
    expect(inspection).toMatchObject({ link: body.link, data: body.data });
  });

  it("holds no reading for bytes that are not an object", async () => {
    const blob = new PlainBlob(Uint8Array.of(0, 10, 255));
    expect(await readRendering(blob)).toEqual({ inspection: blob, reading: undefined });
  });
});

describe("the reading of a blob", () => {
  it("is a Markdown body left to its frame, which reads its closure with no further read of the source", async () => {
    await expectFramedBody(body);
  });

  it("is none for an object of a schema of the same title that has another field", async () => {
    const lookalike = schema("Markdown Body", { text: string(), more: string() });
    const object = encodeObject(lookalike, { text: "## Identity\n", more: "" });
    expect(await readingOf(object, lookalike, schemaRoot)).toBeUndefined();
  });

  it("is that a body does not fit its schema, where its data does not, and is left to no frame", async () => {
    const misfit = new DecodedObject(objectFormat.encode(new ObjectValue(markdownBodySchema.link, { text: 7 })));
    expect(await readingOf(new TaggedObject(misfit, noBlobs), markdownBodySchema, schemaRoot)).toEqual({
      kind: "unread",
      renderer: bodyRenderer,
      error: new Error('the data does not fit its schema: ["text"]: not a string'),
    });
  });

  it("is a post with its data, and its body read in place", async () => {
    const data = { title: "Identity", publishedOn: "2026-10-20", body: Reference.fromBlob(body) };
    const post = encodeObject(postSchema, data);
    expect(await readingOf(post, postSchema, body, markdownBodySchema, schemaRoot)).toMatchObject({
      kind: "read",
      renderer: postRenderer,
      value: {
        post: { title: "Identity", publishedOn: "2026-10-20" },
        body: {
          link: body.link,
          rendering: { status: "fulfilled", value: { reading: { kind: "read", renderer: bodyRenderer } } },
        },
      },
    });
  });

  it.each(schemes)(
    "is the signature with who signed, by which key, and the object read in place, where a $name key signed it",
    async (scheme) => {
      const root = SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(1));
      const agent = SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(2));
      const identity = identities.encode(root.publicKey, { agents: [agent.publicKey], at: 1763078400000 });
      const signedIdentity = await signedIdentities.sign(identity, root);
      const signature = await signatures.sign(body, agent, signedIdentity);
      expect(await readingOf(signature.object, ...(await readClosureBlobs(signature.object)))).toMatchObject({
        kind: "read",
        renderer: signatureRenderer,
        value: {
          signature: {
            link: signature.link,
            signedIdentity: { identity: { identifier: keys.encode(root.publicKey).link } },
            key: { link: keys.encode(agent.publicKey).link },
          },
          object: {
            link: body.link,
            rendering: { status: "fulfilled", value: { reading: { kind: "read", renderer: bodyRenderer } } },
          },
        },
      });
    },
  );

  it("is the signature and the body it signs, read of the scope the object is read of", async () => {
    const blobs = (await readClosureBlobs(signature.object)).map(({ bytes }) => decodeBlob(bytes));
    const read = await readObject(new Reference(signature.link, new ExtendedScope(noBlobs, blobs)));
    expect((await readRendering(read)).reading).toMatchObject({
      kind: "read",
      renderer: signatureRenderer,
      value: {
        signature: { link: signature.link },
        object: {
          link: body.link,
          rendering: { status: "fulfilled", value: { reading: { kind: "read", renderer: bodyRenderer } } },
        },
      },
    });
  });

  it("is the signature where the scope gives a later identity version that does not list its key", async () => {
    const laterIdentity = identities.encode(root.publicKey, { prior: signedIdentity, at: 1763164800000 });
    const later = await signedIdentities.sign(laterIdentity, root);
    const blobs = [...(await readClosureBlobs(signature.object)), ...(await readClosureBlobs(later.object))];
    const scope = new ExtendedScope(noBlobs, blobs);
    const { reading } = await readRendering(new TaggedObject(signature.object, scope));
    expect(reading).toMatchObject({
      kind: "read",
      renderer: signatureRenderer,
      value: { signature: { link: signature.link } },
    });
  });

  it("is that the signature does not verify, for one whose bytes are altered", async () => {
    const bytes = signature.signature.map((byte, index) => (index === 1 ? byte ^ 1 : byte));
    const altered = encodeObject(signatureSchema, {
      signedIdentity: Reference.fromBlob(signedIdentity.object),
      object: Reference.fromBlob(body),
      signature: bytes,
    });
    expect(await readingOf(altered, ...(await readClosureBlobs(signature.object)))).toEqual({
      kind: "unread",
      renderer: signatureRenderer,
      error: new Error(`the signature does not verify for ${body.link}`),
    });
  });
});
