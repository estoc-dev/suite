import {
  type EncodedObject,
  encodeObject,
  type Link,
  LinkValue,
  linksIn,
  type Reader,
  type Schema,
  type ValueMap,
} from "@estoc/object";
import { any, type DataOf, link, schema, string } from "@estoc/schema";
import type { BlobWithClosure } from "./blob-with-closure.ts";
import {
  comparisonAlong,
  pathValueOf,
  type RowPaths,
  rowReaderOf,
  type ValueComparedWith,
  type ValuePath,
} from "./definition.ts";

/**
 * What gives the rows of one blob, whichever collection the blob is a member of. What it did with a
 * blob, the rows it gave or that it threw and with what message, is kept under the link of its
 * definition, so any mapping of that definition is taken to do the same with that blob. The
 * definition of each mapping made here says all that this depends on besides the blob and its
 * closure, but for a function given under a name, which the name stands for.
 */
export interface Mapping<F extends ValueMap> {
  readonly definition: EncodedObject;
  readonly rowSchema: Schema<F>;
  rowsOf(blob: BlobWithClosure): AsyncIterable<EncodedObject<F>>;
}

export interface HeldBlob {
  readonly link: Link<unknown>;
  readonly bytes: Uint8Array;
}

const linkTo = <T>({ link }: { readonly link: Link<T> }): LinkValue<T> => new LinkValue(link);

const rowsTakenSchema = schema("Rows Taken", { rows: link<Schema>(), paths: any() });

export function mappingTaking<F extends ValueMap>(rows: Schema<F>, paths: RowPaths): Mapping<F> {
  const rowOf = rowReaderOf(rows, paths);
  const pathValues = Object.entries(paths).map(([rowField, path]) => [rowField, pathValueOf(path)]);
  return {
    definition: encodeObject(rowsTakenSchema, { rows: linkTo(rows), paths: Object.fromEntries(pathValues) }),
    rowSchema: rows,
    async *rowsOf(blob) {
      const row = await rowOf(blob);
      if (row !== undefined) yield encodeObject(rows, row as F);
    },
  };
}

export const memberSchema = schema("Member", { member: link() });

const membersSelectedSchema = schema("Members Selected", { path: any(), value: any() });

export function mappingWhere<T>(path: ValuePath<T>, value: ValueComparedWith<T>): Mapping<DataOf<typeof memberSchema>> {
  const isSelected = comparisonAlong(path, value);
  return {
    definition: encodeObject(membersSelectedSchema, { path: pathValueOf(path), value }),
    rowSchema: memberSchema,
    async *rowsOf(blob) {
      if (await isSelected(blob)) yield encodeObject(memberSchema, { member: linkTo(blob) });
    },
  };
}

const rowsOfSchemaSchema = schema("Rows Of Schema", { rows: link<Schema>() });

export function mappingOf<F extends ValueMap>(rows: Schema<F>): Mapping<F> {
  return {
    definition: encodeObject(rowsOfSchemaSchema, { rows: linkTo(rows) }),
    rowSchema: rows,
    async *rowsOf(blob) {
      const row = await blob.objectOf(rows);
      if (row !== undefined) yield row;
    },
  };
}

export type LinkedRow<N extends string> = Readonly<Record<N, LinkValue<unknown>>>;

const linkedRowFields = { rows: link<Schema>(), field: string() };
const rowsOfEachLinkSchema = schema("Rows Of Each Link", linkedRowFields);
const rowsOfEachInClosureSchema = schema("Rows Of Each In Closure", linkedRowFields);

function mappingOfEachLinked<N extends string>(
  definitionSchema: Schema<DataOf<typeof rowsOfEachLinkSchema>>,
  rows: Schema<LinkedRow<N>>,
  field: N,
  linksOf: (linkedBlob: BlobWithClosure) => Iterable<Link<unknown>>,
): Mapping<ValueMap> {
  return {
    definition: encodeObject(definitionSchema, { rows: linkTo(rows), field }),
    rowSchema: rows,
    async *rowsOf(blob) {
      const row = await blob.objectOf(rows);
      if (row === undefined) return;
      for (const link of linksOf(await blob.blobAt(row.data[field].link)))
        yield encodeObject(rows, { ...row.data, [field]: new LinkValue(link) });
    },
  };
}

// A schema says that a field holds a link, and not what the link leads to, so the rows given are of
// the schema of the rows read.
export const mappingOfEachLinkFrom = <N extends string>(rows: Schema<LinkedRow<N>>, field: N): Mapping<ValueMap> =>
  mappingOfEachLinked(rowsOfEachLinkSchema, rows, field, (linkedBlob) => linkedBlob.links);

export const mappingOfEachInClosureAt = <N extends string>(rows: Schema<LinkedRow<N>>, field: N): Mapping<ValueMap> =>
  mappingOfEachLinked(rowsOfEachInClosureSchema, rows, field, (linkedBlob) => linkedBlob.closure.keys());

const rowsJoinedSchema = schema("Rows Joined", { rows: link<Schema>(), field: string(), linked: link() });

/** The rows are of `joinedRows`, which holds the fields of `rows` and those of what `linked` gives. */
export function mappingJoinedAt<N extends string>(
  rows: Schema<LinkedRow<N>>,
  field: N,
  linked: Mapping<ValueMap>,
  joinedRows: Schema<ValueMap>,
): Mapping<ValueMap> {
  return {
    definition: encodeObject(rowsJoinedSchema, { rows: linkTo(rows), field, linked: linkTo(linked.definition) }),
    rowSchema: joinedRows,
    async *rowsOf(blob) {
      const row = await blob.objectOf(rows);
      if (row === undefined) return;
      const linkedBlob = await blob.blobAt(row.data[field].link);
      for await (const linkedRow of linked.rowsOf(linkedBlob))
        yield encodeObject(joinedRows, { ...row.data, ...linkedRow.data });
    },
  };
}

const rowsNamedSchema = schema("Rows Named", { name: string(), rows: link<Schema>() });

export function mappingNamed<F extends ValueMap>(
  name: string,
  rows: Schema<F>,
  rowsOf: (blob: HeldBlob, reader: Reader) => Iterable<NoInfer<F>> | AsyncIterable<NoInfer<F>>,
): Mapping<F> {
  return {
    definition: encodeObject(rowsNamedSchema, { name, rows: linkTo(rows) }),
    rowSchema: rows,
    async *rowsOf({ link, bytes, reader, closure }) {
      for await (const row of rowsOf({ link, bytes }, reader)) {
        const object = encodeObject(rows, row);
        for (const linked of linksIn(object.data))
          if (!closure.has(linked)) throw new Error(`a row of ${link} links to ${linked}, which is not in its closure`);
        yield object;
      }
    },
  };
}
