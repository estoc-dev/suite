import { encodeMarkdownBody, markdownBodySchema, postSchema } from "@estoc/blog";
import { ed25519, eip191, loadIdentity, SoftwareSigner, signatureSchema, solanaOffchain } from "@estoc/identity";
import { AbsentBlob, Blob, encodeObject, type Link, LinkValue, ObjectValue, objectFormat } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { bodyRenderer } from "../src/body-renderer.ts";
import { postRenderer } from "../src/post-renderer.ts";
import { renderers } from "../src/renderers.ts";
import { signatureRenderer } from "../src/signature-renderer.ts";

const readerOf = (blobs: readonly Blob[]) => new Map<Link<unknown>, Blob>(blobs.map((blob) => [blob.link, blob]));

const readingAt = async (blob: Blob, others: readonly Blob[] = []) =>
  (await renderers.read(blob.link, readerOf([blob, ...others]))).reading;

const body = encodeMarkdownBody("## Identity\n");
const post = encodeObject(postSchema, {
  title: "Identity",
  description: "Who signs.",
  publishedOn: "2026-10-20",
  body: new LinkValue(body.link),
});

const schemes = [ed25519, eip191, solanaOffchain];
const { keys, publish, signatures } = loadIdentity(schemes);
const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
const agent = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(2));
const signedIdentity = await publish(root, { agents: [agent.publicKey], at: 1763078400000 });
const signature = await signatures.sign(body, agent, signedIdentity);

describe("the reading of an object", () => {
  it("is the closure of a Markdown body, as far as the reader gives it, for its frame to read", async () => {
    expect(await readingAt(body, markdownBodySchema.blobs)).toEqual({
      kind: "read",
      renderer: bodyRenderer,
      value: { link: body.link, blobs: [body, ...markdownBodySchema.blobs] },
    });
  });

  it("is the body with its blob alone where the reader has no blob for the schema of the body", async () => {
    expect(await readingAt(body)).toEqual({
      kind: "read",
      renderer: bodyRenderer,
      value: { link: body.link, blobs: [body] },
    });
  });

  it("is nothing for an object of a schema of the same title that has another field", async () => {
    const lookalike = schema("Markdown Body", { text: string(), more: string() });
    const object = encodeObject(lookalike, { text: "## Identity\n", more: "" });
    expect(await readingAt(object, lookalike.blobs)).toBeUndefined();
  });

  it("is that a body does not fit its schema, where its data does not, and is left to no frame", async () => {
    const misfit = new Blob(objectFormat.encode(new ObjectValue(markdownBodySchema.link, { text: 7 })));
    expect(await readingAt(misfit)).toEqual({
      kind: "unread",
      renderer: bodyRenderer,
      error: new Error('the data does not fit its schema: ["text"]: not a string'),
    });
  });

  it("is the post with its body read in place", async () => {
    expect(await readingAt(post, [body])).toMatchObject({
      kind: "read",
      renderer: postRenderer,
      value: {
        post: { title: "Identity", description: "Who signs.", publishedOn: "2026-10-20" },
        body: { link: body.link, reading: { kind: "read", renderer: bodyRenderer, value: { link: body.link } } },
      },
    });
  });

  it("is the post, with the link of its body that the reader gives no blob for", async () => {
    expect(await readingAt(post)).toMatchObject({
      kind: "read",
      renderer: postRenderer,
      value: { body: { link: body.link, inspection: new AbsentBlob(body.link), reading: undefined } },
    });
  });

  it.each(schemes)(
    "is the signature with who signed, by which key and over which object, and that object read in place, where a $name key signed it",
    async (scheme) => {
      const root = SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(1));
      const agent = SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(2));
      const signedIdentity = await publish(root, { agents: [agent.publicKey], at: 1763078400000 });
      const signature = await signatures.sign(post, agent, signedIdentity);
      expect(await readingAt(signature.object, [...signedIdentity.blobs, post, body])).toMatchObject({
        kind: "read",
        renderer: signatureRenderer,
        value: {
          signature: {
            link: signature.link,
            signedIdentity: { identity: { identifier: keys.encode(root.publicKey).link } },
            key: { link: keys.encode(agent.publicKey).link },
            signedObject: post.link,
          },
          object: { link: post.link, reading: { kind: "read", renderer: postRenderer } },
        },
      });
    },
  );

  it("is the signature where the reader gives a later identity version that does not list its key", async () => {
    const later = await publish(root, { prior: signedIdentity, at: 1763164800000 });
    expect(await readingAt(signature.object, [...signedIdentity.blobs, ...later.blobs])).toMatchObject({
      kind: "read",
      renderer: signatureRenderer,
      value: { signature: { link: signature.link } },
    });
  });

  it("is the link the reader gives no blob for, for a signature whose signed identity it lacks", async () => {
    const reading = await readingAt(signature.object);
    expect(reading).toMatchObject({
      kind: "unread",
      renderer: signatureRenderer,
      error: { link: signedIdentity.link },
    });
    expect(reading).toHaveProperty("error", expect.any(AbsentBlob));
  });

  it("is that the signature does not verify, for one whose bytes are altered", async () => {
    const bytes = signature.signature.map((byte, index) => (index === 1 ? byte ^ 1 : byte));
    const altered = encodeObject(signatureSchema, {
      signedIdentity: new LinkValue(signedIdentity.link),
      object: new LinkValue(signature.signedObject),
      signature: bytes,
    });
    expect(await readingAt(altered, signedIdentity.blobs)).toEqual({
      kind: "unread",
      renderer: signatureRenderer,
      error: new Error(`the signature does not verify for ${body.link}`),
    });
  });
});
