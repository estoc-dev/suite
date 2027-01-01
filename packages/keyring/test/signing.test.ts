import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ed25519, eip191, identityKit, solanaOffchain } from "@estoc/identity";
import { DataObject, encodeObject, type Link, readReachedBlobs, type TaggedObject } from "@estoc/object";
import { type Queryable, QueryableSnapshot } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { BlobsBackend, type Snapshot, Store } from "@estoc/store";
import { nodeDatabase, nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { ActionHost } from "@estoc/task";
import { assert, describe, expect, it, onTestFinished } from "vitest";
import { encodeObjectLinkingAnywhere } from "../../object/test/objects-linking-anywhere.ts";
import { readRootLinks } from "../../query/test/links-read.ts";
import { readRows } from "../../query/test/read-rows.ts";
import { holdUnderRoot } from "../../store/test/hold-under-root.ts";
import { receiveObject, recordAt } from "../../task/test/hosts.ts";
import { keyringServices, recordedSignedObjects, signedObjectSchema, signObjectSchema } from "../src/index.ts";
import { requestToSign, signAt } from "./signing.ts";

const { identities, secretKeys, signatures } = identityKit;
const noteSchema = schema("Note", { text: string() });
const note = encodeObject(noteSchema, { text: "hello" });

function ownKey(fill: number, scheme = ed25519) {
  const secretKey = secretKeys.encode(scheme, new Uint8Array(32).fill(fill));
  return { secretKey, identity: identities.encode(secretKey.key) };
}

const [alice, bob] = [ownKey(1), ownKey(2)];
const request = requestToSign(alice.identity, note);

const hostOver = (queryable: Queryable) => new ActionHost(queryable, () => 0, keyringServices);

async function queryableHolding(
  roots: readonly TaggedObject[],
  store = new Store(new BlobsBackend(nodeMemoryDatabase())),
): Promise<Queryable> {
  await store.commit(roots);
  return new TableQueryable(store, nodeMemoryDatabase());
}

const readHeadName = async ({ store }: Queryable) => (await store.readHead()).readName();

async function signedIn(
  queryable: Queryable,
  head = queryable.store.readHead(),
): Promise<[request: Link<unknown>, signer: Link<unknown>, object: Link<unknown>][]> {
  const rows = await readRows(new QueryableSnapshot(queryable, await head), recordedSignedObjects);
  return Promise.all(
    rows.map(async (row) => {
      const signature = await signatures.read(await row.readLinkedObject(row.data.signature.link));
      return [row.data.request.link, signature.identity.link, signature.signedObject];
    }),
  );
}

const signedByAlice = [[request.link, alice.identity.link, note.link]];

describe("a Sign Object written at a host of the services", () => {
  it.each([ed25519, eip191, solanaOffchain])(
    "is answered with a Signature by its identity over its object, for a key in $name",
    async (scheme) => {
      const { secretKey, identity } = ownKey(1, scheme);
      const queryable = await queryableHolding([secretKey.object]);
      const signature = await signatures.read(await signAt(hostOver(queryable), queryable, identity, note));
      expect([signature.identity.link, signature.signedObject]).toEqual([identity.link, note.link]);
    },
  );

  it("is answered as the identity that it names, where the store records the Secret Keys of two", async () => {
    const queryable = await queryableHolding([alice.secretKey.object, bob.secretKey.object]);
    const requestToBob = requestToSign(bob.identity, note);
    await hostOver(queryable).write(request);
    await hostOver(queryable).write(requestToBob);
    expect(new Set(await signedIn(queryable))).toEqual(
      new Set([...signedByAlice, [requestToBob.link, bob.identity.link, note.link]]),
    );
  });

  it("is held by the store before it is answered", async () => {
    const heads: Snapshot[] = [];
    const store = new (class extends Store {
      override async commit(roots: Iterable<TaggedObject>) {
        await super.commit(roots);
        heads.push(await this.readHead());
      }
    })(new BlobsBackend(nodeMemoryDatabase()));
    const queryable = await queryableHolding([alice.secretKey.object], store);
    heads.length = 0;
    await hostOver(queryable).write(request);
    const [firstHead, secondHead, ...others] = heads;
    assert.exists(firstHead);
    assert.exists(secondHead);
    expect(others).toEqual([]);
    expect(await firstHead.get(request.link)).toBeDefined();
    expect(await signedIn(queryable, Promise.resolve(firstHead))).toEqual([]);
    expect(await signedIn(queryable, Promise.resolve(secondHead))).toEqual(signedByAlice);
  });

  it("changes nothing when it is written again", async () => {
    const queryable = await queryableHolding([alice.secretKey.object]);
    await hostOver(queryable).write(request);
    const headName = await readHeadName(queryable);
    await hostOver(queryable).write(request);
    expect(await readHeadName(queryable)).toBe(headName);
  });

  it("is given one answer where it is written by two at one time", async () => {
    const queryable = await queryableHolding([alice.secretKey.object]);
    await Promise.all([hostOver(queryable).write(request), hostOver(queryable).write(request)]);
    expect(await signedIn(queryable)).toEqual(signedByAlice);
  });

  it("is recorded and has no answer where the store records no Secret Key of its identity, and has one once an action records that Secret Key", async () => {
    const queryable = await queryableHolding([bob.secretKey.object]);
    await hostOver(queryable).write(request);
    expect(await readRootLinks(queryable)).toContain(request.link);
    expect(await signedIn(queryable)).toEqual([]);
    await recordAt(hostOver(queryable), async () => ({ output: undefined, roots: [alice.secretKey.object] }));
    expect(await signedIn(queryable)).toEqual(signedByAlice);
  });

  it("has no answer where the Secret Key of its identity only came to the store, with its Secret", async () => {
    const queryable = await queryableHolding([]);
    await holdUnderRoot(queryable.store, alice.secretKey.object);
    await hostOver(queryable).write(request);
    expect(await signedIn(queryable)).toEqual([]);
  });

  it("has no answer where it names as its identity an object of another schema", async () => {
    const queryable = await queryableHolding([alice.secretKey.object]);
    const misfit = encodeObjectLinkingAnywhere(signObjectSchema, { identity: alice.identity.key.object, object: note });
    await hostOver(queryable).write(misfit);
    expect(await signedIn(queryable)).toEqual([]);
  });

  it("is given an answer that leads to neither the Secret Key nor its Secret", async () => {
    const queryable = await queryableHolding([alice.secretKey.object]);
    await hostOver(queryable).write(request);
    const [signedObject] = await readRows(
      new QueryableSnapshot(queryable, await queryable.store.readHead()),
      recordedSignedObjects,
    );
    assert.exists(signedObject);
    const reachedLinks = Array.from(await readReachedBlobs(signedObject), ({ link }) => link);
    expect(reachedLinks).toContain(note.link);
    expect(reachedLinks).not.toContain(alice.secretKey.link);
    expect(reachedLinks).not.toContain(new DataObject(alice.secretKey.object, secretKeys.schema).data.secret.link);
  });
});

describe("a Sign Object that a stranger sent", () => {
  it("has no answer, neither as it comes in nor when the store is opened again", async () => {
    const queryable = await queryableHolding([alice.secretKey.object]);
    await receiveObject(hostOver(queryable), request);
    await hostOver(queryable).answerHeldRequests();
    expect(await queryable.store.get(request.link)).toBeDefined();
    expect(await signedIn(queryable)).toEqual([]);
  });
});

describe("a Signed Object that a stranger sent", () => {
  it("is not taken for the answer to the request that it names", async () => {
    const queryable = await queryableHolding([alice.secretKey.object]);
    const { object: signature } = await signatures.sign(note, bob.secretKey.signer);
    await receiveObject(hostOver(queryable), encodeObject(signedObjectSchema, { request, signature }));
    expect(await signedIn(queryable)).toEqual([]);
    await hostOver(queryable).write(request);
    expect(await signedIn(queryable)).toEqual(signedByAlice);
  });
});

describe("a Sign Object that was not answered before its store was closed", () => {
  it("is answered once the store is opened again and its host answers what is held", async () => {
    const folder = await mkdtemp(join(tmpdir(), "keyring-"));
    onTestFinished(() => rm(folder, { recursive: true }));
    const open = () => new BlobsBackend(nodeDatabase(join(folder, "blobs.db")));
    const closedBackend = open();
    await new Store(closedBackend).commit([alice.secretKey.object]);
    await new Store(closedBackend).commit([request]);
    closedBackend.close();

    const backend = open();
    onTestFinished(() => backend.close());
    const queryable = await queryableHolding([], new Store(backend));
    expect(await signedIn(queryable)).toEqual([]);
    await hostOver(queryable).answerHeldRequests();
    expect(await signedIn(queryable)).toEqual(signedByAlice);
  });
});
