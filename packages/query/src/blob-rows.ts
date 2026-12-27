import {
  type Blob,
  checkObject,
  type DataObject,
  type DataWithTargetsOf,
  encodeObject,
  type LinkItem,
  type SchemaObject,
  TaggedObject,
} from "@estoc/object";
import { integer, link, optional, schema } from "@estoc/schema";

export type LinkRowSchema<T = unknown> = SchemaObject<{
  readonly title: "Link";
  readonly fields: { readonly link: LinkItem<T> };
}>;

/**
 * why: given for what its rows link to and not held as one value, as the bytes are the same for all and the type
 * of the field alone tells what a link leads to.
 */
export const linkSchema = <T = unknown>(): LinkRowSchema<T> => schema("Link", { link: link<T>() });

export const heldBlobSchema = schema("Held Blob", { blob: link(), size: integer(), schema: optional(link()) });

async function readHeldBlobData(blob: Blob): Promise<DataWithTargetsOf<typeof heldBlobSchema>> {
  const object = checkObject(blob);
  const schemaBlob = object instanceof TaggedObject ? await object.readLinkedBlob(object.type) : undefined;
  return { blob, size: blob.bytes.length, ...(schemaBlob === undefined ? {} : { schema: schemaBlob }) };
}

export async function heldBlobOf(blob: Blob): Promise<DataObject<typeof heldBlobSchema>> {
  return encodeObject(heldBlobSchema, await readHeldBlobData(blob));
}

export const committedBlobSchema = schema("Committed Blob", {
  blob: link(),
  revision: integer(),
  size: integer(),
  schema: optional(link()),
});

export const committedRootSchema = schema("Committed Root", { root: link<TaggedObject>(), revision: integer() });

export async function committedBlobOf(
  blob: Blob,
  firstRevision: number,
): Promise<DataObject<typeof committedBlobSchema>> {
  return encodeObject(committedBlobSchema, { ...(await readHeldBlobData(blob)), revision: firstRevision });
}
