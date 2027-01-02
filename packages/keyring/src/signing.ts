import { identityKit, identitySchema, type signatureSchema } from "@estoc/identity";
import { DataObject, encodeObject } from "@estoc/object";
import { type RowQuery, roots } from "@estoc/query";
import { link, schema } from "@estoc/schema";
import { type Service, singleAnswerService } from "@estoc/task";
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

export const recordedSignedObjects: RowQuery<typeof signedObjectSchema> = roots.rowsOf(signedObjectSchema);

const unansweredRequests = roots.rowsOf(signObjectSchema).subtracting(recordedSignedObjects.blobsLinkedAt("request"));

export const signingService: Service = singleAnswerService(
  unansweredRequests,
  async (request) => {
    const identity = new DataObject(await request.readLinkedObject(request.data.identity.link), identitySchema);
    return heldKeys.rowsWhere("key", identity.data.key.link);
  },
  async (request, heldKey) => {
    const { signer } = await identityKit.secretKeys.read(await heldKey.readLinkedObject(heldKey.data.secretKey.link));
    const signature = await identityKit.signatures.sign(await request.readLinkedBlob(request.data.object.link), signer);
    return encodeObject(signedObjectSchema, { request, signature: signature.object });
  },
);
