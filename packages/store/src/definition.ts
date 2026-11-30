import {
  type EncodedObject,
  encodeObject,
  type Field,
  hasLoneSurrogate,
  type Item,
  type Link,
  LinkValue,
  memberOf,
  type Schema,
  type SchemaDocument,
  type Value,
  type ValueMap,
} from "@estoc/object";
import { array, type DataOf, link, schema } from "@estoc/schema";
import type { BlobWithClosure } from "./blob-with-closure.ts";

/** Where there is a `memberSchema`, the path takes a value of an object written to it, and of no other. */
type Path =
  | { readonly take: "field"; readonly name: string; readonly memberSchema: Schema }
  | { readonly take: "link" | "schema"; readonly memberSchema: Schema | undefined };

declare const end: unique symbol;

let pathOf: (valuePath: ValuePath<unknown>) => Path;

/** `F` holds the fields that the path can take: none where it does not say the schema of the object. */
export class ObjectPath<F extends ValueMap> {
  readonly #memberSchema: Schema<F> | undefined;

  constructor(memberSchema?: Schema<F>) {
    this.#memberSchema = memberSchema;
  }

  field<N extends keyof F & string>(name: N): ValuePath<F[N]> {
    if (this.#memberSchema === undefined)
      throw new Error(`a path takes the field ${name} of an object whose schema it does not say`);
    return new ValuePath({ take: "field", name, memberSchema: this.#memberSchema });
  }

  get link(): ValuePath<LinkValue<EncodedObject<F>>> {
    return new ValuePath({ take: "link", memberSchema: this.#memberSchema });
  }

  get schema(): ValuePath<LinkValue<Schema>> {
    return new ValuePath({ take: "schema", memberSchema: this.#memberSchema });
  }
}

export class ValuePath<T> {
  declare readonly [end]?: T;
  readonly #path: Path;

  static {
    pathOf = (valuePath) => valuePath.#path;
  }

  constructor(path: Path) {
    this.#path = path;
  }
}

export const anyMemberObject: ObjectPath<Record<never, never>> = new ObjectPath();

export function memberObjectOf<F extends ValueMap>(schema: Schema<F>): ObjectPath<F> {
  return new ObjectPath(schema);
}

/** Each path takes a value of a blob that is read, where the blob is an object. */
export type RowPaths = { readonly [rowField: string]: ValuePath<unknown> };

export function pathValueOf(valuePath: ValuePath<unknown>): ValueMap {
  const { memberSchema, ...taken } = pathOf(valuePath);
  return memberSchema === undefined ? taken : { ...taken, memberSchema: new LinkValue(memberSchema.link) };
}

const nameOf = (type: Item): string => (type.type === "array" ? `array of ${nameOf(type.items)}` : type.type);

export const fieldOf = ({ fields }: SchemaDocument, name: string): Field | undefined =>
  Object.hasOwn(fields, name) ? fields[name] : undefined;

const typeOf = ({ optional: _, ...type }: Field): Item => type;

function fieldTakenBy(path: Path, refuse: (reason: string) => never): Field {
  if (path.take !== "field") return { type: "link" };
  const { document } = path.memberSchema;
  const field = fieldOf(document, path.name);
  if (field === undefined) return refuse(`takes the field ${path.name}, which ${document.title} has not`);
  return field;
}

function requirePathsToFit(rows: Schema, paths: readonly (readonly [rowField: string, path: Path])[]): void {
  const rowDocument = rows.document;
  if (paths.length === 0) throw new Error("rows taken along no path read nothing");
  const rowFields = new Set(paths.map(([rowField]) => rowField));
  for (const name of Object.keys(rowDocument.fields))
    if (!rowFields.has(name)) throw new Error(`no path is given for the field ${name} of ${rowDocument.title}`);
  for (const [name, path] of paths) {
    const rowField = fieldOf(rowDocument, name);
    if (rowField === undefined) throw new Error(`a path is given for ${name}, which ${rowDocument.title} has not`);
    const refuse = (reason: string): never => {
      throw new Error(`the path of ${name} in ${rowDocument.title} ${reason}`);
    };
    const field = fieldTakenBy(path, refuse);
    // What a row takes of a field that an object left out is not settled.
    if (path.take === "field" && field.optional === true)
      refuse(`takes the field ${path.name}, which an object of ${path.memberSchema.document.title} may leave out`);
    const [type, rowType] = [nameOf(typeOf(field)), nameOf(typeOf(rowField))];
    if (type !== rowType) refuse(`gives ${type}, and the row takes ${rowType}`);
  }
}

async function valueTakenBy(path: Path, blob: BlobWithClosure, namedSchema: Link<Schema>): Promise<Value | undefined> {
  const data = path.memberSchema === undefined ? {} : (await blob.objectOf(path.memberSchema))?.data;
  if (data === undefined) return undefined;
  if (path.take === "field") return memberOf(data, path.name);
  return new LinkValue(path.take === "link" ? blob.link : namedSchema);
}

export type ComparedValue = LinkValue<unknown> | string | number | boolean;

/** Links are compared as addresses, so a link is compared with one that is said to link to anything. */
export type ValueComparedWith<T> = T extends LinkValue<unknown> ? LinkValue<unknown> : Extract<T, ComparedValue>;

const comparedTypes: readonly string[] = ["link", "string", "integer", "boolean"];

const comparedTypeOf = (value: ComparedValue): string =>
  value instanceof LinkValue ? "link" : Number.isInteger(value) ? "integer" : typeof value;

const isSameValue = (value: Value | undefined, compared: ComparedValue): boolean =>
  value instanceof LinkValue && compared instanceof LinkValue ? value.link === compared.link : value === compared;

function requireComparison(path: Path, value: ComparedValue): void {
  const refuse = (reason: string): never => {
    throw new Error(`the path compared ${reason}`);
  };
  const type = nameOf(typeOf(fieldTakenBy(path, refuse)));
  if (!comparedTypes.includes(type))
    refuse(`gives ${type}, and what is compared is a link, a string, an integer or a boolean`);
  if (comparedTypeOf(value) !== type) refuse(`gives ${type}, and the value given is not one`);
  if (typeof value === "string" && hasLoneSurrogate(value))
    refuse("gives string, and the value given holds a lone surrogate, which no string of an object does");
}

export function comparisonAlong(
  valuePath: ValuePath<unknown>,
  value: ComparedValue,
): (blob: BlobWithClosure) => Promise<boolean> {
  const path = pathOf(valuePath);
  requireComparison(path, value);
  return async (blob) => {
    const { namedSchema } = blob;
    return namedSchema !== undefined && isSameValue(await valueTakenBy(path, blob, namedSchema), value);
  };
}

export function requireFieldComparedWith(rows: Schema, field: string, value: ComparedValue): void {
  requireComparison({ take: "field", name: field, memberSchema: rows }, value);
}

type RowEntry = readonly [rowField: string, value: Value | undefined];

const hasValue = (entry: RowEntry): entry is readonly [string, Value] => entry[1] !== undefined;

export function rowReaderOf(
  rows: Schema,
  rowPaths: RowPaths,
): (blob: BlobWithClosure) => Promise<ValueMap | undefined> {
  const paths = Object.entries(rowPaths).map(([rowField, path]) => [rowField, pathOf(path)] as const);
  requirePathsToFit(rows, paths);
  return async (blob) => {
    const { namedSchema } = blob;
    if (namedSchema === undefined) return undefined;
    const entries: RowEntry[] = [];
    for (const [rowField, path] of paths) entries.push([rowField, await valueTakenBy(path, blob, namedSchema)]);
    // A row may hold a field named `__proto__`, which assigning to an object would leave out.
    return entries.every(hasValue) ? Object.fromEntries(entries) : undefined;
  };
}

/**
 * It says how rows come of the blobs that an index reads: each part is the definition of a mapping.
 * Which blobs those are, what the rows are called and what they are ordered by are no part of it, so
 * none of them changes its link.
 */
const indexDefinitionSchema = schema("Index Definition", { rows: link<Schema>(), parts: array(link()) });

export type IndexDefinition = EncodedObject<DataOf<typeof indexDefinitionSchema>> & {
  /** What the links of `data.parts` are to, in their order. */
  readonly parts: readonly EncodedObject[];
};

export function indexDefinitionOf(rows: Schema, parts: readonly EncodedObject[]): IndexDefinition {
  const definition = encodeObject(indexDefinitionSchema, {
    rows: new LinkValue(rows.link),
    parts: parts.map(({ link }) => new LinkValue(link)),
  });
  return { ...definition, parts };
}
