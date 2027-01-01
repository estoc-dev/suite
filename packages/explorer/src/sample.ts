import { encodeMarkdownBody, postSchema } from "@estoc/blog";
import { ed25519, identityKit } from "@estoc/identity";
import { signedObjectSchema, signObjectSchema } from "@estoc/keyring";
import { type DataObject, decodeBlob, encodeObject } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeDatabase } from "@estoc/store/node";
import { writtenObjectsOf } from "@estoc/task";

const photoSchema = schema("Photo", { caption: string(), image: link() });

const DAY = 24 * 60 * 60 * 1000;
const firstDay = Date.UTC(2026, 0, 1);

const [database, ...rest] = process.argv.slice(2);
if (database === undefined || rest.length > 0) {
  console.error("Usage: sample.ts <database>");
  process.exitCode = 1;
} else {
  const backend = new BlobsBackend(nodeDatabase(database));
  try {
    await writeSample(new Store(backend));
  } finally {
    backend.close();
  }
}

async function writePost(store: Store, day: number, text: string): Promise<DataObject> {
  const at = firstDay + day * DAY;
  const body = encodeMarkdownBody(text);
  const post = encodeObject(postSchema, {
    title: `Post ${day + 1}`,
    publishedOn: new Date(at).toISOString().slice(0, 10),
    body,
  });
  await store.commit(writtenObjectsOf([post], at));
  return post;
}

async function writeSample(store: Store): Promise<void> {
  for (let day = 0; day < 120; day++) await writePost(store, day, `Written on day ${day + 1}.\n\n- one\n- two`);
  const longPost = await writePost(
    store,
    120,
    Array.from({ length: 40 }, (_, at) => `Paragraph ${at + 1} of a post longer than a page.`).join("\n\n"),
  );
  const image = decodeBlob(
    new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><circle cx="4" cy="4" r="3"/></svg>',
    ),
  );
  const photo = encodeObject(photoSchema, { caption: "A circle", image });
  const photoDay = firstDay + 121 * DAY;
  await store.commit(writtenObjectsOf([photo], photoDay));

  const { identities, secretKeys, signatures } = identityKit;
  // why: recorded as the Create Identity action records an identity, from a secret fixed here since the
  // action draws another each run.
  const secretKey = secretKeys.encode(ed25519, new Uint8Array(32).fill(1));
  const identityDay = firstDay + 122 * DAY;
  const identity = identities.encode(secretKey.key);
  await store.commit([secretKey.object, ...writtenObjectsOf([identity.object], identityDay)]);
  const request = encodeObject(signObjectSchema, { identity: identity.object, object: longPost });
  const signature = await signatures.sign(longPost, secretKey.signer);
  await store.commit([request, encodeObject(signedObjectSchema, { request, signature: signature.object })]);
}
