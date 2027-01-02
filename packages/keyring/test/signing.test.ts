import { ed25519, eip191, identityKit, solanaOffchain } from "@estoc/identity";
import { DataObject, encodeObject, type Link, readReachedBlobs, type TaggedObject } from "@estoc/object";
import { type Queryable, QueryableSnapshot } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { ActionHost } from "@estoc/task";
import { assert, describe, expect, it } from "vitest";
import { encodeObjectLinkingAnywhere } from "../../object/test/objects-linking-anywhere.ts";
import { readRootLinks } from "../../query/test/links-read.ts";
import { readRows } from "../../query/test/read-rows.ts";
import { holdUnderRoot } from "../../store/test/hold-under-root.ts";
import { receiveObject } from "../../task/test/hosts.ts";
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

async function queryableHolding(roots: readonly TaggedObject[]): Promise<Queryable> {
  const store = new Store(new BlobsBackend(nodeMemoryDatabase()));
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
      const signature = await signatures.read(await signAt(hostOver(queryable), identity, note));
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

  it("is committed along with its answer", async () => {
    const queryable = await queryableHolding([alice.secretKey.object]);
    const nextHead = queryable.store.readHeadOtherThan(await readHeadName(queryable), new AbortController().signal);
    await hostOver(queryable).write(request);
    expect(await (await nextHead).get(request.link)).toBeDefined();
    expect(await signedIn(queryable, nextHead)).toEqual(signedByAlice);
  });

  it("changes nothing when it is written again", async () => {
    const queryable = await queryableHolding([alice.secretKey.object]);
    await hostOver(queryable).write(request);
    const headName = await readHeadName(queryable);
    await hostOver(queryable).write(request);
    expect(await readHeadName(queryable)).toBe(headName);
  });

  it("is given one answer where it is written twice at one time", async () => {
    const queryable = await queryableHolding([alice.secretKey.object]);
    const host = hostOver(queryable);
    await Promise.all([host.write(request), host.write(request)]);
    expect(await signedIn(queryable)).toEqual(signedByAlice);
  });

  it.each<[string, () => Promise<Queryable>, DataObject<typeof signObjectSchema>, string]>([
    [
      "the store records no Secret Key of its identity",
      () => queryableHolding([bob.secretKey.object]),
      request,
      "the store has no Held Key for it",
    ],
    [
      "the Secret Key of its identity only came to the store, with its Secret",
      async () => {
        const queryable = await queryableHolding([]);
        await holdUnderRoot(queryable.store, alice.secretKey.object);
        return queryable;
      },
      request,
      "the store has no Held Key for it",
    ],
    [
      "it names as its identity an object of another schema",
      () => queryableHolding([alice.secretKey.object]),
      encodeObjectLinkingAnywhere(signObjectSchema, { identity: alice.identity.key.object, object: note }),
      "the object is written to",
    ],
  ])("is refused where %s, and nothing is committed", async (_, holding, refusedRequest, problem) => {
    const queryable = await holding();
    const headName = await readHeadName(queryable);
    await expect(hostOver(queryable).write(refusedRequest)).rejects.toThrow(problem);
    expect(await readHeadName(queryable)).toBe(headName);
    expect(await readRootLinks(queryable)).not.toContain(refusedRequest.link);
  });

  it("is answered where it was refused before and the store records the Secret Key of its identity since", async () => {
    const queryable = await queryableHolding([]);
    await expect(hostOver(queryable).write(request)).rejects.toThrow(request.link);
    await queryable.store.commit([alice.secretKey.object]);
    await hostOver(queryable).write(request);
    expect(await signedIn(queryable)).toEqual(signedByAlice);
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

describe("a Sign Object that a store records with no Signed Object for it", () => {
  it("is given none when the store is opened", async () => {
    const queryable = await queryableHolding([alice.secretKey.object, request]);
    await hostOver(queryable).answerHeldRequests();
    expect(await signedIn(queryable)).toEqual([]);
  });
});
