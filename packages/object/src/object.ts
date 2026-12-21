import { DecodedObject } from "./decoded-object.ts";
import { Blob, type Link } from "./link.ts";
import { objectFormat, readFields } from "./object-format.ts";
import { describeProblems, type Problem } from "./problem.ts";
import type { DataOf, Schema, SchemaObject } from "./schema.ts";
import { HeldBlobs, readerOfObject, refusalOfObjectBytes, TaggedObject } from "./tagged-object.ts";
import { collectReaders, ObjectValue, type ValueMap } from "./value.ts";
import { UnreadableData } from "./value-encoding.ts";

/**
 * why: given to the schemas of this package and not exported from it, so that the data of an object is read as
 * fields by its schema alone.
 */
export function fieldsWrittenTo(schema: Schema, object: TaggedObject): ValueMap {
  if (object.type !== schema.link) throw new Error(`the object is written to ${object.type}, not to ${schema.link}`);
  return readFields(object);
}

export class MalformedObject {
  readonly blob: Blob;
  readonly reason: string;

  constructor(blob: Blob, reason: string) {
    this.blob = blob;
    this.reason = reason;
  }
}

export class MisfitObject {
  readonly object: TaggedObject;
  readonly schema: Schema;
  readonly data: ValueMap | undefined;
  readonly problems: readonly Problem[];

  constructor(object: TaggedObject, schema: Schema, data: ValueMap | undefined, problems: readonly Problem[]) {
    this.object = object;
    this.schema = schema;
    this.data = data;
    this.problems = problems;
  }

  get reason(): string {
    return describeProblems(this.problems);
  }
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function misfitOf(
  object: TaggedObject,
  schema: Schema,
  problemsOf: (data: ValueMap) => Iterable<Problem>,
): MisfitObject | undefined {
  let data: ValueMap;
  try {
    data = fieldsWrittenTo(schema, object);
  } catch (error) {
    const problem = error instanceof UnreadableData ? error.problem : { path: [], message: reasonOf(error) };
    return new MisfitObject(object, schema, undefined, [problem]);
  }
  const problems = Array.from(problemsOf(data));
  return problems.length === 0 ? undefined : new MisfitObject(object, schema, data, problems);
}

export function checkObject(blob: Blob): TaggedObject | MalformedObject {
  if (blob instanceof TaggedObject) return blob;
  try {
    new DecodedObject(blob);
  } catch (error) {
    return new MalformedObject(blob, reasonOf(error));
  }
  throw refusalOfObjectBytes(blob);
}

export class DataObject<S extends SchemaObject = SchemaObject> extends TaggedObject {
  declare readonly link: Link<DataObject<S>>;
  readonly data: DataOf<S>;
  readonly schema: S;

  constructor(object: TaggedObject, schema: S) {
    super(object, readerOfObject(object));
    this.data = schema.validate(fieldsWrittenTo(schema, this));
    this.schema = schema;
  }
}

export function encodeObject<S extends SchemaObject>(schema: S, data: NoInfer<DataOf<S>>): DataObject<S> {
  const blob = new Blob(objectFormat.encode(new ObjectValue(schema.link, data)));
  return new DataObject(new TaggedObject(blob, new HeldBlobs([schema], collectReaders(data))), schema);
}

async function readLinkedObject(source: TaggedObject, link: Link<unknown>): Promise<TaggedObject> {
  const object = checkObject(await source.readLinkedBlob(link));
  if (object instanceof MalformedObject) throw new Error(`${link} is not an object: ${object.reason}`);
  return object;
}

export function readObject(source: TaggedObject, link: Link<unknown>): Promise<TaggedObject>;
export function readObject<S extends SchemaObject>(
  source: TaggedObject,
  link: Link<unknown>,
  schema: S,
): Promise<DataObject<S>>;
export async function readObject(
  source: TaggedObject,
  link: Link<unknown>,
  schema?: SchemaObject,
): Promise<TaggedObject> {
  const object = await readLinkedObject(source, link);
  return schema === undefined ? object : new DataObject(object, schema);
}

export async function readObjectNaming<S extends SchemaObject>(
  source: TaggedObject,
  link: Link<unknown>,
  schema: S,
): Promise<DataObject<S> | undefined> {
  const object = checkObject(await source.readLinkedBlob(link));
  return object instanceof TaggedObject && object.type === schema.link ? new DataObject(object, schema) : undefined;
}

export function objectFitting<S extends SchemaObject>(blob: Blob, schema: S): DataObject<S> | undefined {
  const object = checkObject(blob);
  const checkedObject = object instanceof TaggedObject ? schema.checkObject(object) : undefined;
  return checkedObject instanceof DataObject ? checkedObject : undefined;
}

export async function readObjectFitting<S extends SchemaObject>(
  source: TaggedObject,
  link: Link<unknown>,
  schema: S,
): Promise<DataObject<S> | undefined> {
  return objectFitting(await source.readLinkedBlob(link), schema);
}
