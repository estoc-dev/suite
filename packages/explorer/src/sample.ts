import { encodeMarkdownBody, postSchema } from "@estoc/blog";
import { ed25519, identityKit, SoftwareSigner } from "@estoc/identity";
import { type DataObject, decodeBlob, encodeObject, Reference } from "@estoc/object";
import { RecordStore } from "@estoc/record";
import { link, schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeDatabase } from "@estoc/store/node";
import { commitTaskBatch, joinedBatch, writtenObjectsOf } from "@estoc/task";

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
    await writeSample(new RecordStore(new Store(backend)));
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
    body: Reference.fromBlob(body),
  });
  await commitTaskBatch(joinedBatch({ roots: [post] }, writtenObjectsOf([post], at)), store);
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
  const photo = encodeObject(photoSchema, { caption: "A circle", image: Reference.fromBlob(image) });
  await commitTaskBatch(joinedBatch({ roots: [photo] }, writtenObjectsOf([photo], firstDay + 121 * DAY)), store);

  const { identities, secretKeys, signatures, signedIdentities } = identityKit;
  const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
  // why: recorded as the Generate Key action records a key, from a secret fixed here since the action
  // draws another each run.
  const agentKey = secretKeys.encode(ed25519, new Uint8Array(32).fill(2));
  await commitTaskBatch({ statements: [agentKey.object] }, store);
  const agent = agentKey.signer;
  const identity = identities.encode(root.publicKey, { agents: [agent.publicKey], at: firstDay });
  const signedIdentity = await signedIdentities.sign(identity, root);
  const signature = await signatures.sign(longPost, agent, signedIdentity);
  await commitTaskBatch(
    joinedBatch({ roots: [signature.object] }, writtenObjectsOf([signature.object], firstDay + 122 * DAY)),
    store,
  );
}
