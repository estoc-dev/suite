import {
  type EncodedObject,
  encodeObject,
  type Link,
  LinkValue,
  linksIn,
  memberOf,
  type Reader,
  readObjectFitting,
  type Schema,
  type Value,
  type ValueMap,
} from "@estoc/object";
import { type LinkedRow, type RowsTaking, rowsLinkedAt, type TakenValue } from "@estoc/query";
import { any, type DataOf, link, schema, string } from "@estoc/schema";
import type { BlobWithClosure } from "./blob-with-closure.ts";
import type { RowsExpression } from "./expression.ts";

/**
 * must: the definition says all that the rows depend on besides the blob and its closure, but for a
 * function given under a name, which the name stands for. What a mapping did with a blob is kept
 * under the link of its definition, so any mapping of that definition is taken to do the same.
 */
export interface Mapping<F extends ValueMap> {
  readonly definition: EncodedObject;
  /**
   * why: a function that the definition names is looked for here and not as a blob is read, since
   * what is thrown as a blob is read is kept as what the mapping did with that blob.
   */
  boundTo(functions: FunctionTable): BoundMapping<F>;
}

export interface BoundMapping<F extends ValueMap> {
  rowsOf(blob: BlobWithClosure): AsyncIterable<EncodedObject<F>>;
}

export interface HeldBlob {
  readonly link: Link<unknown>;
  readonly bytes: Uint8Array;
}

const linkTo = <T>({ link }: { readonly link: Link<T> }): LinkValue<T> => new LinkValue(link);

const rowsTakenSchema = schema("Rows Taken", { rows: link<Schema>(), rowsRead: link(), taken: any() });

type ValueTaking = (rowRead: EncodedObject, reader: Reader) => Promise<Value | undefined>;

interface ValueTaken {
  readonly definition: ValueMap;
  readonly valueTakenOf: ValueTaking;
}

function valueTakenBy(rowsRead: RowsExpression, taken: TakenValue): ValueTaken {
  if (taken.take === "link") return { definition: { ...taken }, valueTakenOf: async ({ link }) => new LinkValue(link) };
  if (taken.take === "field")
    return { definition: { ...taken }, valueTakenOf: async ({ data }) => memberOf(data, taken.name) };
  const rowsLinked = rowsLinkedAt(rowsRead, taken.link);
  if (rowsLinked === undefined)
    throw new Error(
      `nothing tells which rows a row of ${rowsRead.rowSchema.document.title} links to under ${taken.link}`,
    );
  const { rowSchema } = rowsLinked;
  return {
    // why: the schema of the rows linked to is part of it, as a blob that names another is no row of them.
    definition: { ...taken, rows: linkTo(rowSchema) },
    async valueTakenOf({ link, data }, reader) {
      const linked = memberOf(data, taken.link) as LinkValue<unknown>;
      const rowLinked = await readObjectFitting(reader, linked.link, rowSchema);
      if (rowLinked === undefined)
        throw new Error(
          `${link} links under ${taken.link} to ${linked.link}, which is no row of ${rowSchema.document.title}`,
        );
      return memberOf(rowLinked.data, taken.name);
    },
  };
}

export function mappingTaking<F extends ValueMap>({
  rows,
  rowSchema,
  taken,
}: RowsTaking<RowsExpression, F>): Mapping<F> {
  const rowsRead = mappingOf(rows.rowSchema);
  const valuesTaken = taken.map(([rowField, value]) => [rowField, valueTakenBy(rows, value)] as const);
  return {
    definition: encodeObject(rowsTakenSchema, {
      rows: linkTo(rowSchema),
      rowsRead: linkTo(rowsRead.definition),
      taken: Object.fromEntries(valuesTaken.map(([rowField, { definition }]) => [rowField, definition])),
    }),
    boundTo(functions) {
      const boundRowsRead = rowsRead.boundTo(functions);
      return {
        async *rowsOf(blob) {
          for await (const rowRead of boundRowsRead.rowsOf(blob)) {
            const members: (readonly [string, Value | undefined])[] = [];
            for (const [rowField, { valueTakenOf }] of valuesTaken)
              members.push([rowField, await valueTakenOf(rowRead, blob.reader)]);
            // why: a row may hold a field named `__proto__`, which assigning to an object would leave out.
            yield encodeObject(rowSchema, Object.fromEntries(members) as F);
          }
        },
      };
    },
  };
}

const rowsOfSchemaSchema = schema("Rows Of Schema", { rows: link<Schema>() });

export function mappingOf<F extends ValueMap>(rows: Schema<F>): Mapping<F> {
  const bound: BoundMapping<F> = {
    async *rowsOf(blob) {
      const row = await blob.objectOf(rows);
      if (row !== undefined) yield row;
    },
  };
  return { definition: encodeObject(rowsOfSchemaSchema, { rows: linkTo(rows) }), boundTo: () => bound };
}

export const heldObjectSchema = schema("Held Object", { schema: link<Schema>(), object: link() });

const rowsOfObjectsSchema = schema("Rows Of Objects", { rows: link<Schema>() });

export const mappingOfObjects: Mapping<DataOf<typeof heldObjectSchema>> = {
  definition: encodeObject(rowsOfObjectsSchema, { rows: linkTo(heldObjectSchema) }),
  boundTo: () => ({
    async *rowsOf({ link, namedSchema }) {
      if (namedSchema !== undefined)
        yield encodeObject(heldObjectSchema, { schema: new LinkValue(namedSchema), object: new LinkValue(link) });
    },
  }),
};

const linkedRowFields = { rows: link<Schema>(), field: string() };
const rowsOfEachLinkSchema = schema("Rows Of Each Link", linkedRowFields);
const rowsOfEachInClosureSchema = schema("Rows Of Each In Closure", linkedRowFields);

function mappingOfEachLinked<N extends string>(
  definitionSchema: Schema<DataOf<typeof rowsOfEachLinkSchema>>,
  rows: Schema<LinkedRow<N>>,
  field: N,
  linksOf: (linkedBlob: BlobWithClosure) => Iterable<Link<unknown>>,
): Mapping<ValueMap> {
  const bound: BoundMapping<ValueMap> = {
    async *rowsOf(blob) {
      const row = await blob.objectOf(rows);
      if (row === undefined) return;
      for (const link of linksOf(await blob.blobAt(row.data[field].link)))
        yield encodeObject(rows, { ...row.data, [field]: new LinkValue(link) });
    },
  };
  return { definition: encodeObject(definitionSchema, { rows: linkTo(rows), field }), boundTo: () => bound };
}

/**
 * why: a schema says that a field holds a link, and not what the link leads to, so the rows given are
 * of the schema of the rows read.
 */
export const mappingOfEachLinkFrom = <N extends string>(rows: Schema<LinkedRow<N>>, field: N): Mapping<ValueMap> =>
  mappingOfEachLinked(rowsOfEachLinkSchema, rows, field, (linkedBlob) => linkedBlob.links);

export const mappingOfEachInClosureAt = <N extends string>(rows: Schema<LinkedRow<N>>, field: N): Mapping<ValueMap> =>
  mappingOfEachLinked(rowsOfEachInClosureSchema, rows, field, (linkedBlob) => linkedBlob.closure.keys());

/** must: pick the name at random where the function is written, as `crypto.randomUUID()` gives one. */
export type FunctionName = `${string}-${string}-${string}-${string}-${string}`;

type RowsOfBlob<F extends ValueMap> = (blob: HeldBlob, reader: Reader) => Iterable<F> | AsyncIterable<F>;

let rowsFunctionOf: <F extends ValueMap>(named: NamedFunction<F>) => RowsOfBlob<F>;

/**
 * - must: the rows depend on the closure of what is read alone, which is all that `reader` gives,
 *   as the rows of a blob are kept for wherever it is read. What depends on what else is written,
 *   such as whether something replaced an object, is worked out from the rows when they are read.
 * - must: what `rowsOf` did with a blob is kept under `name` and `rows`, and a function of that name
 *   is taken to do the same with that blob each time. Nothing checks that it does, so give another
 *   name to a function that would give other rows of some blob or the same in another order, throw
 *   where the other gave rows, or throw with another message, as after a change to what it calls.
 */
export class NamedFunction<F extends ValueMap> {
  readonly name: FunctionName;
  readonly label: string;
  readonly rows: Schema<F>;
  readonly #rowsOf: RowsOfBlob<F>;

  static {
    rowsFunctionOf = (named) => named.#rowsOf;
  }

  // why: what `rowsOf` gives is held to `rows` here, and nowhere after, since a table holds functions of any rows.
  constructor(name: FunctionName, label: string, rows: Schema<F>, rowsOf: RowsOfBlob<NoInfer<F>>) {
    this.name = name;
    this.label = label;
    this.rows = rows;
    this.#rowsOf = rowsOf;
  }
}

let functionIn: <F extends ValueMap>(functions: FunctionTable, name: FunctionName, rows: Schema<F>) => NamedFunction<F>;

export class FunctionTable {
  readonly #functions = new Map<FunctionName, NamedFunction<ValueMap>>();

  static {
    functionIn = <F extends ValueMap>(functions: FunctionTable, name: FunctionName, rows: Schema<F>) => {
      const named = functions.#functions.get(name);
      if (named?.rows.link !== rows.link)
        throw new Error(
          `an index reads rows of ${rows.document.title} of the function named ${name}, and the table of functions holds none`,
        );
      // why: two schemas of one link are one schema, which the compiler cannot tell.
      return named as NamedFunction<F>;
    };
  }

  constructor(functions: Iterable<NamedFunction<ValueMap>>) {
    for (const named of functions) {
      const other = this.#functions.get(named.name);
      if (other !== undefined) throw new Error(`${other.label} and ${named.label} are both named ${named.name}`);
      this.#functions.set(named.name, named);
    }
  }
}

const rowsNamedSchema = schema("Rows Named", { name: string(), rows: link<Schema>() });

export function mappingNamed<F extends ValueMap>(name: FunctionName, rows: Schema<F>): Mapping<F> {
  return {
    definition: encodeObject(rowsNamedSchema, { name, rows: linkTo(rows) }),
    boundTo(functions) {
      const rowsOf = rowsFunctionOf(functionIn(functions, name, rows));
      return {
        async *rowsOf({ link, bytes, reader, closure }) {
          for await (const row of rowsOf({ link, bytes }, reader)) {
            const object = encodeObject(rows, row);
            for (const linked of linksIn(object.data))
              if (!closure.has(linked))
                throw new Error(`a row of ${link} links to ${linked}, which is not in its closure`);
            yield object;
          }
        },
      };
    },
  };
}
