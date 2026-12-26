import {
  type Blob,
  checkObject,
  type DataObject,
  encodeObject,
  type LinkItem,
  Reference,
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

export async function heldBlobOf(blob: Blob): Promise<DataObject<typeof heldBlobSchema>> {
  const object = checkObject(blob);
  const schemaBlob = object instanceof TaggedObject ? await object.readLinkedBlob(object.type) : undefined;
  return encodeObject(heldBlobSchema, {
    blob: Reference.fromBlob(blob),
    size: blob.bytes.length,
    ...(schemaBlob === undefined ? {} : { schema: Reference.fromBlob(schemaBlob) }),
  });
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
  const { data } = await heldBlobOf(blob);
  return encodeObject(committedBlobSchema, { ...data, revision: firstRevision });
}
