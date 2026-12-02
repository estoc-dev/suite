import { type CurveScheme, identityKit, type SignedIdentityObject, SoftwareSigner } from "@estoc/identity";
import { type Link, LinkValue } from "@estoc/object";
import { FunctionTable, type Reading, SqliteBackend, Store, type Task, Tasks } from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
import { countingIdentityVersions, type People, peopleFunctions, peopleIn } from "../src/index.ts";

export const { keys, signatures, signedIdentities, publish } = identityKit;

export const signer = (scheme: CurveScheme, fill = 1) =>
  SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(fill));
export const key = (scheme: CurveScheme, fill = 1) => signer(scheme, fill).key;

export const taskOf = (store: Store, at = 0): Promise<Task> => new Tasks(store, () => at).run(async (task) => task);

export const readingOf = (store: Store, at = 0): Promise<Reading> => new Tasks(store, () => at).reading();

export async function storeHavingSeen(...versions: readonly SignedIdentityObject[]): Promise<Store> {
  const store = new Store(new SqliteBackend(nodeDatabases()), new FunctionTable(peopleFunctions));
  await store.commit({ roots: versions.map(({ link }) => link), blobs: versions.flatMap(({ blobs }) => blobs) });
  return store;
}

export const peopleHavingSeen = async (...versions: readonly SignedIdentityObject[]): Promise<People> =>
  peopleIn(await readingOf(await storeHavingSeen(...versions)));

/** why: the rows come in no order that says anything, so the links of the counting ones are sorted. */
export async function countingVersionsIn(store: Store, { identity }: SignedIdentityObject) {
  const ofIdentifier = countingIdentityVersions.rowsWhere("identifier", new LinkValue(identity.identifier));
  const counting: Link<unknown>[] = [];
  const current: Link<unknown>[] = [];
  for await (const { data } of ofIdentifier.boundTo(await store.snapshot())) {
    counting.push(data.signedIdentity.link);
    if (data.isCurrent) current.push(data.signedIdentity.link);
  }
  return { counting: counting.sort(), current };
}

export const sortedLinksOf = (held: readonly { readonly link: Link<unknown> }[]) => held.map(({ link }) => link).sort();
