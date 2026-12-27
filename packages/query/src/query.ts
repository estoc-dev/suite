import type { Blob, SchemaObject } from "@estoc/object";
import type { heldBlobSchema, LinkRowSchema } from "./blob-rows.ts";
import { closureOf } from "./input.ts";
import { replaceInput } from "./input-replacement.ts";
import { rowsUnion } from "./kept-rows.ts";
import { heldBlobOfBlob, objectOfBlob, rowOfSchema } from "./member-functions.ts";
import type { MemberType } from "./member-type.ts";
import type { NamedFunction } from "./named-function.ts";
import type { ObjectQuery, RowQuery } from "./queries.ts";
import type { QueryNode } from "./query-node.ts";
import { linkRows, rowsOfFunction } from "./rows-of-collection.ts";

// why: under symbols that the package does not export, as the fields under them tell the types what the members
// and the class are, and hold nothing to read.
export declare const memberType: unique symbol;

export declare const classType: unique symbol;

export type MemberOf<C extends Query> = C[typeof memberType];

/**
 * - why: the class and not `C`, as `C` may tell more of a query than its class does, such as which
 *   node it is of, and a query made of it is of another node.
 * - why: a field and not `QueryOf<MemberOf<C>>`, as the types work out a field of a type parameter by its
 *   constraint and leave a conditional type of it unresolved.
 */
export type ClassOf<C extends Query> = C[typeof classType];

/**
 * - why: it tells of no store, so a module declares the members it reads with no queryable at hand.
 * - why: a class for members of each kind and not a type parameter of one class, as a type parameter is erased
 *   at run time: one class would hold the methods that read fields on blobs as well, and each of them would
 *   refuse blobs on its own.
 * - must: make one of a node whose members are of the class, and rows of the schema given, as the class
 *   alone tells which members the node gives, and nothing checks it against the node.
 */
export class Query {
  declare readonly [memberType]: Blob;
  declare readonly [classType]: Query;
  readonly node: QueryNode;

  constructor(node: QueryNode) {
    this.node = node;
  }

  get memberType(): MemberType<MemberOf<this>> {
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: the type is that of the members the node gives, which the class and the schema of the query tell the types.
    return this.node.memberType as MemberType<MemberOf<this>>;
  }

  union<C extends Query>(this: C, ...others: readonly C[]): ClassOf<C> {
    return rowsUnion([this, ...others]);
  }

  rowsOf<T extends SchemaObject>(rowSchema: T): RowQuery<T> {
    return rowOfSchema(rowSchema).membersOf(this);
  }

  rowsOfFunction<T extends SchemaObject>(namedFunction: NamedFunction<T>): RowQuery<T> {
    return rowsOfFunction(this, namedFunction);
  }

  objects(): ObjectQuery {
    return objectOfBlob.membersOf(this);
  }

  blobRows(): RowQuery<typeof heldBlobSchema> {
    return heldBlobOfBlob.membersOf(this);
  }

  linkRows(): RowQuery<LinkRowSchema<MemberOf<this>>> {
    return linkRows(this);
  }

  /** why: each member is in its closure whether or not it is an object, so no member is lost where the closure is taken. */
  closure(): Query {
    return closureOf(this);
  }

  /**
   * why: declared again of `input`, and not held beside it, so its link tells the input it reads, and what goes
   * by the link of a query, as tables do, keeps apart what it reads of each input.
   */
  replacingInputWith<C extends Query>(this: C, input: Query): ClassOf<C> {
    return replaceInput(this, input);
  }
}
