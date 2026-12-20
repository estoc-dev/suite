import {
  AbsentBlob,
  type Blob,
  blobAt,
  checkObject,
  DataObject,
  hasObjectTag,
  type Link,
  MalformedObject,
  MisfitObject,
  type Reader,
  type Schema,
  SchemaObject,
  schemaRoot,
  TaggedObject,
} from "@estoc/object";

export class UncheckedObject {
  readonly object: TaggedObject;
  readonly schema: MalformedObject | MisfitObject;

  constructor(object: TaggedObject, schema: UncheckedObject["schema"]) {
    this.object = object;
    this.schema = schema;
  }
}

export type CheckedObject = MisfitObject | DataObject | SchemaObject;

export type ObjectInspection = UncheckedObject | CheckedObject;

export type BlobInspection = Blob | MalformedObject | ObjectInspection;

export type LinkInspection = AbsentBlob | BlobInspection;

export function isObjectInspection(inspection: LinkInspection): inspection is ObjectInspection {
  return (
    inspection instanceof UncheckedObject ||
    inspection instanceof MisfitObject ||
    inspection instanceof DataObject ||
    inspection instanceof SchemaObject
  );
}

export const inspectedObjectOf = (inspection: ObjectInspection): TaggedObject =>
  inspection instanceof TaggedObject ? inspection : inspection.object;

export const schemaOf = (inspection: CheckedObject): Schema =>
  inspection instanceof SchemaObject ? schemaRoot : inspection.schema;

/**
 * must: this reads whatever is there by the schema the object names, so a title is the one its schema gave
 * itself and data that fits says only that its shape is right; whose the object is, and whether a
 * signature verifies, is for the caller to settle.
 */
export async function inspectObject(object: TaggedObject): Promise<ObjectInspection> {
  if (object.descriptor === schemaRoot.link) return schemaRoot.checkObject(object);
  const schema = await readSchema(object);
  return schema instanceof SchemaObject ? schema.checkObject(object) : new UncheckedObject(object, schema);
}

async function readSchema(object: TaggedObject): Promise<SchemaObject | UncheckedObject["schema"]> {
  const schema = checkObject(await object.readLinkedBlob(object.descriptor));
  return schema instanceof MalformedObject ? schema : schemaRoot.checkObject(schema);
}

const objectOfBlob = (blob: Blob): Blob | TaggedObject | MalformedObject =>
  hasObjectTag(blob) ? checkObject(blob) : blob;

export async function inspectBlob(blob: Blob): Promise<BlobInspection> {
  const object = objectOfBlob(blob);
  return object instanceof TaggedObject ? inspectObject(object) : object;
}

export async function inspectLink(link: Link<unknown>, reader: Reader): Promise<LinkInspection> {
  const blob = await blobAt(reader, link);
  if (blob === undefined) return new AbsentBlob(link);
  const object = objectOfBlob(blob);
  return object instanceof TaggedObject ? inspectObject(new TaggedObject(object, reader)) : object;
}
