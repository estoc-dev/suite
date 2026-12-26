import type { Blob, SchemaObject } from "@estoc/object";
import type { heldBlobSchema, LinkRowSchema } from "./blob-rows.ts";
import type { Objects, Rows } from "./collection.ts";
import type { CollectionQuery } from "./collection-query.ts";
import { closureOf } from "./input.ts";
import { collectionBoundTo } from "./input-binding.ts";
import { rowsUnion } from "./kept-rows.ts";
import { heldBlobOfBlob, objectOfBlob, rowOfSchema } from "./member-functions.ts";
import type { MemberType } from "./member-type.ts";
import type { NamedFunction } from "./named-function.ts";
import { linkRows, rowsOfFunction } from "./rows-of-collection.ts";

// why: under symbols that the package does not export, as the fields under them tell the types what the members
// and the class are, and hold nothing to read.
export declare const memberType: unique symbol;

export declare const classType: unique symbol;

export type MemberOf<C extends Blobs> = C[typeof memberType];

/**
 * - why: the class and not `C`, as `C` may tell more of a collection than its class does, such as which
 *   query it is of, and a collection made of it is of another query.
 * - why: a field and not `CollectionOf<MemberOf<C>>`, as the types work out a field of a type parameter by its
 *   constraint and leave a conditional type of it unresolved.
 */
export type ClassOf<C extends Blobs> = C[typeof classType];

/**
 * - why: it is bound to no store, so a module declares the members it reads with no queryable at hand.
 * - why: a class for members of each kind and not a type parameter of one class, as a type parameter is erased
 *   at run time: one class would hold the methods that read fields on blobs as well, and each of them would
 *   refuse blobs on its own.
 * - must: make one of a query whose members are of the class, and rows of the schema given, as the class
 *   alone tells which members the query gives, and nothing checks it against the query.
 */
export class Blobs {
  declare readonly [memberType]: Blob;
  declare readonly [classType]: Blobs;
  readonly query: CollectionQuery;

  constructor(query: CollectionQuery) {
    this.query = query;
  }

  get memberType(): MemberType<MemberOf<this>> {
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: the type is that of the members the query gives, which the class and the schema of the collection tell the types.
    return this.query.memberType as MemberType<MemberOf<this>>;
  }

  union<C extends Blobs>(this: C, ...others: readonly C[]): ClassOf<C> {
    return rowsUnion([this, ...others]);
  }

  rowsOf<T extends SchemaObject>(rowSchema: T): Rows<T> {
    return rowOfSchema(rowSchema).membersOf(this);
  }

  rowsOfFunction<T extends SchemaObject>(namedFunction: NamedFunction<T>): Rows<T> {
    return rowsOfFunction(this, namedFunction);
  }

  objects(): Objects {
    return objectOfBlob.membersOf(this);
  }

  blobRows(): Rows<typeof heldBlobSchema> {
    return heldBlobOfBlob.membersOf(this);
  }

  linkRows(): Rows<LinkRowSchema<MemberOf<this>>> {
    return linkRows(this);
  }

  /** why: each member is in its closure whether or not it is an object, so no member is lost where the closure is taken. */
  closure(): Blobs {
    return closureOf(this);
  }

  /**
   * why: the collection is declared with `input` wherever it reads its input, and holds no second input beside
   * the one that `input` reads, so what is given is a query of that input as any other is.
   */
  boundTo<C extends Blobs>(this: C, input: Blobs): ClassOf<C> {
    return collectionBoundTo(this, input);
  }
}
