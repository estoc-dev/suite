import { identityKit, identitySchema, type signatureSchema } from "@estoc/identity";
import { DataObject, type DataOf, encodeObject } from "@estoc/object";
import { heldBlobs, type RowQuery, roots } from "@estoc/query";
import { link, schema } from "@estoc/schema";
import { headServiceOver, type Service } from "@estoc/task";
import { heldKeys } from "./held-keys.ts";

/**
 * must: write one as a root only where the user of the store asks for `object` to be signed, as the store signs what
 * each among its roots asks for.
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

const signingSchema = schema("Signing", {
  request: link<DataObject<typeof signObjectSchema>>(),
  secretKey: link(),
});

const signings = roots
  .rowsOf(signObjectSchema)
  .rowsJoinedAt("identity", heldBlobs.rowsOf(identitySchema))
  .rowsTaking(keyedRequestSchema, (taking) => [taking.field("request", "left"), taking.fieldAt("key", "right", "key")])
  .rowsJoinedWhere(heldKeys, (sides) => [sides.same("key", "key")])
  .rowsTaking(signingSchema, (taking) => [
    taking.fieldAt("request", "left", "request"),
    taking.fieldAt("secretKey", "right", "secretKey"),
  ]);

/** why: a request as an identity of whose key the store records no Secret Key is in none, and has no answer here. */
const unansweredSignings = signings
  .rowsLeftJoinedWhere(recordedSignedObjects, (sides) => [sides.same("request", "request")])
  .rowsLacking("right")
  .collectionLinkedAt("left", signings.memberType);

async function signObject(signing: DataObject<typeof signingSchema>) {
  const request = new DataObject(await signing.readLinkedObject(signing.data.request.link), signObjectSchema);
  const { signer } = await identityKit.secretKeys.read(await signing.readLinkedObject(signing.data.secretKey.link));
  const signature = await identityKit.signatures.sign(await request.readLinkedBlob(request.data.object.link), signer);
  return encodeObject(signedObjectSchema, { request, signature: signature.object });
}

export const signingService: Service = headServiceOver(unansweredSignings, signObject);
