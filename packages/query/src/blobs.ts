import type { Bytes, SchemaObject, ValueMap } from "@estoc/object";
import type { LinkData } from "./blob-rows.ts";
import type { RowsExpression } from "./expression.ts";
import { rowsUnion } from "./kept-rows.ts";
import { objectOfBlob, rowOfSchema } from "./member-functions.ts";
import { membersOf } from "./members-of.ts";
import type { NamedFunction } from "./named-function.ts";
import type { Objects } from "./objects.ts";
import type { Rows } from "./rows.ts";
import { linkRows, rowsOfFunction } from "./rows-of-members.ts";

// why: symbols that the package does not export, as the fields under them tell the types what the members and
// the class are, and hold nothing to read.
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
 * - must: made by the kind of `expression` alone, as what it gives, since the class tells which members the
 *   expression gives and nothing checks it against them.
 */
export class Blobs {
  declare readonly [memberType]: Bytes<unknown>;
  declare readonly [classType]: Blobs;
  readonly expression: RowsExpression;

  constructor(expression: RowsExpression) {
    this.expression = expression;
  }

  union<C extends Blobs>(this: C, ...others: readonly C[]): ClassOf<C> {
    // why: each collection put together is of the class of `C` or narrower, and so is the class common to them,
    // which the types do not work out.
    return rowsUnion([this, ...others]).given as ClassOf<C>;
  }

  rowsOf<G extends ValueMap>(rowSchema: SchemaObject<G>): Rows<G> {
    return membersOf(this, rowOfSchema(rowSchema)).given;
  }

  rowsOfFunction<G extends ValueMap>(namedFunction: NamedFunction<G>): Rows<G> {
    return rowsOfFunction(this, namedFunction).given;
  }

  objects(): Objects {
    return membersOf(this, objectOfBlob()).given;
  }

  linkRows(): Rows<LinkData<MemberOf<this>>> {
    return linkRows(this).given;
  }
}
