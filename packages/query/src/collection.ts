import type { SchemaObject, ValueMap } from "@estoc/object";
import { Blobs, type ClassOf } from "./blobs.ts";
import type { RowsExpression } from "./expression.ts";
import { Objects } from "./objects.ts";
import { Rows } from "./rows.ts";

// why: the other modules of the cycle import the classes from here and not from blobs.ts or objects.ts. The imports
// of each of those lead to the module that extends its class, so a module that imports one of them first has the
// class extended before it is declared.
export type { MemberOf } from "./blobs.ts";
export { Blobs, type ClassOf, Objects, Rows };

export function collectionAlike<C extends Blobs>(collection: C, expression: RowsExpression): ClassOf<C> {
  // why: the class of `collection` is that of `C` or narrower, which the types do not work out of `instanceof`.
  if (collection instanceof Rows) return new Rows(expression, collection.rowSchema) as ClassOf<C>;
  return (collection instanceof Objects ? new Objects(expression) : new Blobs(expression)) as ClassOf<C>;
}

/**
 * why: the schema says that a field holds a link and not what it leads to, as it is the schema of the rows of every
 * join, ordering, unnesting or link rows. The kind that gives the rows tells `G` of the rows it reads.
 */
export const rowsOfSharedSchema = <G extends ValueMap>(expression: RowsExpression, rowSchema: SchemaObject): Rows<G> =>
  new Rows(expression, rowSchema as SchemaObject<G>);

export function membersTold(collection: Blobs): string {
  if (collection instanceof Rows) return `rows of ${collection.rowSchema.title}`;
  return collection instanceof Objects ? "objects" : "blobs";
}

export const isRows = (collection: Blobs): collection is Rows<ValueMap> => collection instanceof Rows;
