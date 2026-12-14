import type { Bytes, SchemaObject, ValueMap } from "@estoc/object";
import type { LinkData } from "./blob-rows.ts";
import type { Objects, Rows } from "./collection.ts";
import type { RowsExpression } from "./expression.ts";
import { rowsUnion } from "./kept-rows.ts";
import { objectOfBlob, rowOfSchema } from "./member-functions.ts";
import type { NamedFunction } from "./named-function.ts";
import { linkRows, rowsOfFunction } from "./rows-of-collection.ts";

// why: under symbols that the package does not export, as the fields under them tell the types what the members
// and the class are, and hold nothing to read.
export declare const memberType: unique symbol;

export declare const classType: unique symbol;

export type MemberOf<C extends Blobs> = C[typeof memberType];

/**
 * - why: the class and not `C`, as `C` may tell more of a collection than its class does, such as which
 *   expression it is of, and a collection made of it is of another expression.
 * - why: a field and not `CollectionOf<MemberOf<C>>`, as the types work out a field of a type parameter by its
 *   constraint and leave a conditional type of it unresolved.
 */
export type ClassOf<C extends Blobs> = C[typeof classType];

/**
 * - why: it is bound to no store, so a module declares the members it reads with no queryable at hand.
 * - why: a class for members of each kind and not a type parameter of one class, as a type parameter is erased
 *   at run time: one class would hold the methods that read fields on blobs as well, and each of them would
 *   refuse blobs on its own.
 * - must: make one of an expression whose members are of the class, and rows of the schema given, as the class
 *   alone tells which members the expression gives, and nothing checks it against the expression.
 */
export class Blobs {
  declare readonly [memberType]: Bytes<unknown>;
  declare readonly [classType]: Blobs;
  readonly expression: RowsExpression;

  constructor(expression: RowsExpression) {
    this.expression = expression;
  }

  union<C extends Blobs>(this: C, ...others: readonly C[]): ClassOf<C> {
    return rowsUnion([this, ...others]);
  }

  rowsOf<G extends ValueMap>(rowSchema: SchemaObject<G>): Rows<G> {
    return rowOfSchema(rowSchema).membersOf(this);
  }

  rowsOfFunction<G extends ValueMap>(namedFunction: NamedFunction<G>): Rows<G> {
    return rowsOfFunction(this, namedFunction);
  }

  objects(): Objects {
    return objectOfBlob.membersOf(this);
  }

  linkRows(): Rows<LinkData<MemberOf<this>>> {
    return linkRows(this);
  }
}
