import { type CurveScheme, identityKit, type SignedIdentity, SoftwareSigner } from "@estoc/identity";
import { Closure, type DecodedObject, ExtendedScope, type Link, TaggedObject } from "@estoc/object";
import { FunctionTable, type Queryable, QueryableSnapshot } from "@estoc/query";
import { BlobsBackend } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { type Reading, Tasks } from "@estoc/task";
import { readRows } from "../../query/test/read-rows.ts";
import { newRecordStore, wrappedStoreOf } from "../../record/test/stores.ts";
import { identityVersions, type People, peopleFunctions, peopleIn } from "../src/index.ts";

export { publish } from "../../identity/test/fixtures.ts";
export const { keys, signatures, signedIdentities } = identityKit;

export const signer = (scheme: CurveScheme, fill = 1) =>
  SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(fill));
export const key = (scheme: CurveScheme, fill = 1) => signer(scheme, fill).publicKey;

export const tasksAt = (queryable: Queryable, at = 0): Tasks => new Tasks(queryable, () => at);

export const readingOf = (queryable: Queryable, at = 0): Promise<Reading> => new Tasks(queryable, () => at).reading();

export async function queryableHavingSeen(...versions: readonly SignedIdentity[]): Promise<Queryable> {
  const queryable = new TableQueryable(
    newRecordStore(new BlobsBackend(nodeMemoryDatabase())),
    nodeMemoryDatabase(),
    new FunctionTable(peopleFunctions),
  );
  await wrappedStoreOf(queryable.store).commit({ roots: versions.map(({ object }) => object) });
  return queryable;
}

export const peopleHavingSeen = async (...versions: readonly SignedIdentity[]): Promise<People> =>
  peopleIn(await readingOf(await queryableHavingSeen(...versions)));

/** why: the rows come in no order that says anything, so the links are sorted. */
export async function versionsHeldIn(queryable: Queryable, { identity }: SignedIdentity): Promise<Link<unknown>[]> {
  const ofIdentifier = identityVersions.rowsWhere("identifier", identity.identifier);
  const held: Link<unknown>[] = [];
  for (const { data } of await readRows(
    new QueryableSnapshot(queryable, await queryable.store.snapshot()),
    ofIdentifier,
  ))
    held.push(data.signedIdentity.link);
  return held.sort();
}

export async function objectLinkingTo(blob: DecodedObject, ...linked: readonly TaggedObject[]): Promise<TaggedObject> {
  const closures = await Promise.all(linked.map((object) => Closure.readFrom(object)));
  const closureBlobs = closures.flatMap((closure) => [...closure.blobs.values()]);
  return new TaggedObject(blob, new ExtendedScope({ get: async () => undefined }, closureBlobs));
}

export const sortedLinksOf = (held: readonly { readonly link: Link<unknown> }[]) => held.map(({ link }) => link).sort();
