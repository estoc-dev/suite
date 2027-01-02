import { identityKit, identitySchema, type signatureSchema } from "@estoc/identity";
import { DataObject, type DataOf, encodeObject } from "@estoc/object";
import { heldBlobs, type RowQuery, roots } from "@estoc/query";
import { link, schema } from "@estoc/schema";
import { type Service, serviceWithHeldRow } from "@estoc/task";
import { heldKeys } from "./held-keys.ts";

/**
 * must: write one as a root only where the user of the store asks for `object` to be signed, as the signing service
 * signs for each among the roots of whose key the store records a Secret Key.
 */
export const signObjectSchema = schema("Sign Object", {
  identity: link<DataObject<typeof identitySchema>>(),
  object: link(),
});

export const signedObjectSchema = schema("Signed Object", {
  request: link<DataObject<typeof signObjectSchema>>(),
  signature: link<DataObject<typeof signatureSchema>>(),
});

export type SignedObjectData = DataOf<typeof signedObjectSchema>;

export const recordedSignedObjects: RowQuery<typeof signedObjectSchema> = roots.rowsOf(signedObjectSchema);

const keyedRequestSchema = schema("Sign Object With Key", {
  request: link<DataObject<typeof signObjectSchema>>(),
  key: link(),
});

const keyedRequests = roots
  .rowsOf(signObjectSchema)
  .rowsJoinedAt("identity", heldBlobs.rowsOf(identitySchema))
  .rowsTaking(keyedRequestSchema, (taking) => [taking.field("request", "left"), taking.fieldAt("key", "right", "key")]);

const unansweredRequests = keyedRequests
  .rowsLeftJoinedWhere(recordedSignedObjects, (sides) => [sides.same("request", "request")])
  .rowsLacking("right")
  .collectionLinkedAt("left", keyedRequests.memberType);

export const signingService: Service = serviceWithHeldRow(
  unansweredRequests,
  ({ data: { key } }) => heldKeys.rowsWhere("key", key.link),
  async (keyedRequest, heldKey) => {
    const request = new DataObject(
      await keyedRequest.readLinkedObject(keyedRequest.data.request.link),
      signObjectSchema,
    );
    const { signer } = await identityKit.secretKeys.read(await heldKey.readLinkedObject(heldKey.data.secretKey.link));
    const signature = await identityKit.signatures.sign(await request.readLinkedBlob(request.data.object.link), signer);
    return encodeObject(signedObjectSchema, { request, signature: signature.object });
  },
);
