import { type Identity, signatureSchema } from "@estoc/identity";
import { type Blob, DataObject, encodeObject } from "@estoc/object";
import { type Queryable, QueryableSnapshot } from "@estoc/query";
import type { ActionHost } from "@estoc/task";
import { assert } from "vitest";
import { readRows } from "../../query/test/read-rows.ts";
import { recordedSignedObjects, signObjectSchema } from "../src/index.ts";

export const requestToSign = (identity: Identity, object: Blob) =>
  encodeObject(signObjectSchema, { identity: identity.object, object });

/** must: give a host of the services of this package, over `queryable`. */
export async function signAt(
  host: ActionHost,
  queryable: Queryable,
  identity: Identity,
  object: Blob,
): Promise<DataObject<typeof signatureSchema>> {
  const request = requestToSign(identity, object);
  await host.write(request);
  const head = new QueryableSnapshot(queryable, await queryable.store.readHead());
  const [signedObject] = await readRows(head, recordedSignedObjects.rowsWhere("request", request.link));
  assert.exists(signedObject);
  return new DataObject(await signedObject.readLinkedObject(signedObject.data.signature.link), signatureSchema);
}
