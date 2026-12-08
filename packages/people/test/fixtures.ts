import { type CurveScheme, identityKit, type SignedIdentityObject, SoftwareSigner } from "@estoc/identity";
import { type Link, LinkValue } from "@estoc/object";
import { BlobsBackend, CollectionQueryable, FunctionTable, OutcomesBackend, type Reading, Tasks } from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
import { identityVersions, type People, peopleFunctions, peopleIn } from "../src/index.ts";

export const { keys, signatures, signedIdentities, publish } = identityKit;

export const signer = (scheme: CurveScheme, fill = 1) =>
  SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(fill));
export const key = (scheme: CurveScheme, fill = 1) => signer(scheme, fill).key;

export const tasksAt = (queryable: CollectionQueryable, at = 0): Tasks => new Tasks(queryable, () => at);

export const readingOf = (queryable: CollectionQueryable, at = 0): Promise<Reading> =>
  new Tasks(queryable, () => at).reading();

export async function queryableHavingSeen(...versions: readonly SignedIdentityObject[]): Promise<CollectionQueryable> {
  const queryable = new CollectionQueryable(
    new OutcomesBackend(new BlobsBackend(nodeDatabases())),
    new FunctionTable(peopleFunctions),
  );
  await queryable.store.commit({
    roots: versions.map(({ link }) => link),
    blobs: versions.flatMap(({ blobs }) => blobs),
  });
  return queryable;
}

export const peopleHavingSeen = async (...versions: readonly SignedIdentityObject[]): Promise<People> =>
  peopleIn(await readingOf(await queryableHavingSeen(...versions)));

/** why: the rows come in no order that says anything, so the links are sorted. */
export async function versionsHeldIn(
  queryable: CollectionQueryable,
  { identity }: SignedIdentityObject,
): Promise<Link<unknown>[]> {
  const ofIdentifier = identityVersions.rowsWhere("identifier", new LinkValue(identity.identifier));
  const held: Link<unknown>[] = [];
  for await (const { data } of ofIdentifier.boundTo(await queryable.snapshot())) held.push(data.signedIdentity.link);
  return held.sort();
}

export const sortedLinksOf = (held: readonly { readonly link: Link<unknown> }[]) => held.map(({ link }) => link).sort();
