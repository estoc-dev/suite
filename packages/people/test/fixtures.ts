import { type CurveScheme, identityKit, type Signature, SoftwareSigner } from "@estoc/identity";
import { type Blob, encodeObject, type TaggedObject } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { ActionHost } from "@estoc/task";
import { peopleServices } from "../src/index.ts";

export const { signatures } = identityKit;

export const signer = (scheme: CurveScheme, fill = 1) =>
  SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(fill));

export const hostOver = (queryable: Queryable) => new ActionHost(queryable, () => 0, peopleServices);

export async function queryableHoldingUnanswered(
  roots: readonly TaggedObject[],
  backend = new BlobsBackend(nodeMemoryDatabase()),
): Promise<Queryable> {
  const queryable = new TableQueryable(new Store(backend), nodeMemoryDatabase());
  await queryable.store.commit({ roots, at: 0 });
  return queryable;
}

export async function queryableHolding(roots: readonly TaggedObject[]): Promise<Queryable> {
  const queryable = await queryableHoldingUnanswered(roots);
  await hostOver(queryable).answerHeldRequests();
  return queryable;
}

export const retargetSignature = ({ identity, signature }: Signature, object: Blob) =>
  encodeObject(signatures.schema, { identity: identity.object, object, signature });
