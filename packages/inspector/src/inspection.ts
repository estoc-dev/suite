import {
  type Blob,
  checkObject,
  DataObject,
  hasObjectTag,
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

/**
 * must: verify a signature separately before relying on its signer.
 *
 * must: identify a schema by its link, as it gives itself its title.
 */
export type BlobInspection = Blob | MalformedObject | ObjectInspection;

export function isObjectInspection(inspection: BlobInspection): inspection is ObjectInspection {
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

export async function inspectObject(object: TaggedObject, scope?: Reader): Promise<ObjectInspection> {
  if (object.type === schemaRoot.link) return schemaRoot.checkObject(object);
  const schema = await readSchema(object, scope);
  return schema instanceof SchemaObject ? schema.checkObject(object) : new UncheckedObject(object, schema);
}

async function readSchema(object: TaggedObject, scope?: Reader): Promise<SchemaObject | UncheckedObject["schema"]> {
  const schema = checkObject(await object.readLinkedBlob(object.type, scope));
  return schema instanceof MalformedObject ? schema : schemaRoot.checkObject(schema);
}

const objectOfBlob = (blob: Blob): Blob | TaggedObject | MalformedObject =>
  hasObjectTag(blob) ? checkObject(blob) : blob;

export async function inspectBlob(blob: Blob, scope?: Reader): Promise<BlobInspection> {
  const object = objectOfBlob(blob);
  return object instanceof TaggedObject ? inspectObject(object, scope) : object;
}
