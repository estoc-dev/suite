import {
  AbsentBlob,
  type Blob,
  blobAt,
  checkedObjectOf,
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
  readonly schema: AbsentBlob | MalformedObject | MisfitObject;

  constructor(object: TaggedObject, schema: UncheckedObject["schema"]) {
    this.object = object;
    this.schema = schema;
  }
}

export type CheckedObject = MisfitObject | DataObject | SchemaObject;

export type ObjectInspection = UncheckedObject | CheckedObject;

export type LinkInspection = AbsentBlob | Blob | MalformedObject | ObjectInspection;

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
export async function inspectObject(object: TaggedObject, reader: Reader): Promise<ObjectInspection> {
  if (object.descriptor === schemaRoot.link) return schemaRoot.checkedObjectOf(object);
  const schema = await readSchema(object.descriptor, reader);
  return schema instanceof SchemaObject ? schema.checkedObjectOf(object) : new UncheckedObject(object, schema);
}

async function readSchema(
  descriptor: Link<unknown>,
  reader: Reader,
): Promise<SchemaObject | UncheckedObject["schema"]> {
  const blob = await blobAt(reader, descriptor);
  if (blob === undefined) return new AbsentBlob(descriptor);
  const object = checkedObjectOf(blob);
  return object instanceof MalformedObject ? object : schemaRoot.checkedObjectOf(object);
}

export async function inspectLink(link: Link<unknown>, reader: Reader): Promise<LinkInspection> {
  const blob = await blobAt(reader, link);
  if (blob === undefined) return new AbsentBlob(link);
  if (!hasObjectTag(blob)) return blob;
  const object = checkedObjectOf(blob);
  return object instanceof MalformedObject ? object : inspectObject(object, reader);
}
