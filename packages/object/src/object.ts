import { DecodedObject } from "./decoded-object.ts";
import { Blob, type Link } from "./link.ts";
import { objectFormat, readFields } from "./object-format.ts";
import { describeProblems, type Problem } from "./problem.ts";
import type { DataOf, DataWithTargetsOf, Schema, SchemaObject } from "./schema.ts";
import { checkObject, scopeHolding, TaggedObject } from "./tagged-object.ts";
import { LinkValue, ObjectValue, type Value, type ValueMap } from "./value.ts";
import { UnreadableData } from "./value-encoding.ts";

export function fieldsWrittenTo(schema: Schema, object: DecodedObject): ValueMap {
  if (object.type !== schema.link) throw new Error(`the object is written to ${object.type}, not to ${schema.link}`);
  return readFields(object);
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

export class DataObject<S extends SchemaObject = SchemaObject> extends TaggedObject {
  declare readonly link: Link<DataObject<S>>;
  readonly data: DataOf<S>;
  readonly schema: S;

  constructor(object: TaggedObject, schema: S) {
    super(object, object.scope.joinedWith(scopeHolding(schema)));
    this.data = schema.readData(this);
    this.schema = schema;
  }
}

type ValueWithTargets = Exclude<Value, readonly Value[] | ValueMap> | Blob | readonly ValueWithTargets[];

const isList = (value: ValueWithTargets): value is readonly ValueWithTargets[] => Array.isArray(value);

const findTargets = (value: ValueWithTargets): Blob[] =>
  value instanceof Blob ? [value] : isList(value) ? value.flatMap(findTargets) : [];

function replaceTargetsWithLinks(value: ValueWithTargets): Value {
  // why: refused here as well as by the type of the data, which the compiler does not hold a caller to where the
  // schema is a type parameter of it.
  if (value instanceof LinkValue) throw new Error(`a link to ${value.link} is given with no blob to write it of`);
  if (value instanceof Blob) return new LinkValue(value.link);
  return isList(value) ? value.map(replaceTargetsWithLinks) : value;
}

export function encodeObject<S extends SchemaObject>(schema: S, data: NoInfer<DataWithTargetsOf<S>>): DataObject<S> {
  const values = Object.entries<ValueWithTargets>(data);
  const fields = Object.fromEntries(values.map(([name, value]) => [name, replaceTargetsWithLinks(value)]));
  const bytes = objectFormat.encode(new ObjectValue(schema.link, fields));
  const scope = values
    .flatMap(([, value]) => findTargets(value))
    .reduce((scope, target) => scope.joinedWith(scopeHolding(target)), scopeHolding(schema));
  return new DataObject(new TaggedObject(new DecodedObject(bytes), scope), schema);
}

export function objectNaming<S extends SchemaObject>(blob: Blob, schema: S): DataObject<S> | undefined {
  const object = checkObject(blob);
  return object instanceof TaggedObject && object.type === schema.link ? new DataObject(object, schema) : undefined;
}

export function objectFitting<S extends SchemaObject>(blob: Blob, schema: S): DataObject<S> | undefined {
  const object = checkObject(blob);
  const checkedObject = object instanceof TaggedObject ? schema.checkObject(object) : undefined;
  return checkedObject instanceof DataObject ? checkedObject : undefined;
}
