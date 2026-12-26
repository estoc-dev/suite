import { type Blob, type DataObject, encodeObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { Blobs, type CollectionOf, collectionOfType } from "./collection.ts";
import { collectionAt, memberTypeAt } from "./collection-at.ts";
import { CollectionDerivation } from "./collection-derivation.ts";
import type { Grouping } from "./groups.ts";
import { linkTo } from "./links.ts";
import { blobType, type MemberType } from "./member-type.ts";

/**
 * - why: a query reads one input, so each of these in a query stands for the same members, and its type tells
 *   what the query takes them to be there.
 * - must: give a queryable members that are of each type the query reads its input as.
 */
class Input extends CollectionDerivation<typeof Input.schema> {
  static readonly schema = schema("Input", { memberType: link() });

  static async read(object: Input["object"]): Promise<Blobs> {
    const { data } = object;
    return inputOf(await memberTypeAt(data.memberType));
  }

  readonly of = "input";
  readonly memberType: MemberType;
  readonly object: DataObject<typeof Input.schema>;

  constructor(memberType: MemberType) {
    super([]);
    this.memberType = memberType;
    this.object = encodeObject(Input.schema, { memberType: linkTo(memberType.object) });
  }

  collectionLinkedAt(_field: string): undefined {
    return undefined;
  }
}

class ClosureOf extends CollectionDerivation<typeof ClosureOf.schema> {
  static readonly schema = schema("Closure Of", { collection: link() });

  static async read(object: ClosureOf["object"]): Promise<Blobs> {
    const { data } = object;
    return closureOf(await collectionAt(data.collection));
  }

  readonly of = "closureOf";
  readonly collection: Blobs;
  readonly memberType = blobType;
  readonly object: DataObject<typeof ClosureOf.schema>;

  constructor(collection: Blobs) {
    super([collection]);
    this.collection = collection;
    this.object = encodeObject(ClosureOf.schema, { collection: linkTo(collection.query.object) });
  }

  collectionLinkedAt(_field: string): undefined {
    return undefined;
  }
}

/**
 * why: the rows of a group are given where the rows of each group are, of the input read there, so what reads
 * them elsewhere reads them of no input.
 */
function typesReadOfInput(dependency: Blobs | Grouping): MemberType[] {
  const { query } = dependency;
  if (query.of === "input") return [query.memberType];
  return query.of === "rowsOfGroup" ? [] : query.dependencies.flatMap(typesReadOfInput);
}

export function requireTypeFitting(input: Blobs, typeRead: MemberType): void {
  if (!input.query.memberType.fits(typeRead))
    throw new Error("a query is bound to members that are not of a type it reads its input as");
}

export function requireInputFitting(collection: Blobs, input: Blobs): void {
  for (const typeRead of typesReadOfInput(collection)) requireTypeFitting(input, typeRead);
}

export { ClosureOf, Input };

export const inputOf = <M extends Blob>(memberType: MemberType<M>): CollectionOf<M> =>
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: the collection is of the class that the type tells, and the types tell that class of the members of the type.
  collectionOfType(memberType, new Input(memberType)) as CollectionOf<M>;

export const closureOf = (collection: Blobs): Blobs => new Blobs(new ClosureOf(collection));
