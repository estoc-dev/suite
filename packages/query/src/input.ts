import { type Blob, type DataObject, encodeObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { Blobs, type ClassOf, type CollectionOf, collectionLike, collectionOfType } from "./collection.ts";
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
 * - why: what the collection bound reads of its input is read of `input` and not of the input left, so `input` alone
 *   is followed.
 * - why: the rows of a group are given where the rows of each group are, of the input read there, so what reads
 *   them elsewhere reads them of no input.
 */
function typesReadOfInput(dependency: Blobs | Grouping): MemberType[] {
  const { query } = dependency;
  if (query.of === "input") return [query.memberType];
  if (query.of === "rowsOfGroup") return [];
  const read = query.of === "membersBoundTo" ? [query.input] : query.dependencies;
  return read.flatMap(typesReadOfInput);
}

export function requireInputFitting(collection: Blobs, input: Blobs): void {
  for (const typeRead of typesReadOfInput(collection))
    if (!input.query.memberType.fits(typeRead))
      throw new Error("a query is bound to members that are not of a type it reads its input as");
}

class MembersBoundTo extends CollectionDerivation<typeof MembersBoundTo.schema> {
  static readonly schema = schema("Members Bound To", { collection: link(), input: link() });

  static async read(object: MembersBoundTo["object"]): Promise<Blobs> {
    const { data } = object;
    return membersBoundTo(await collectionAt(data.collection), await collectionAt(data.input));
  }

  readonly of = "membersBoundTo";
  readonly collection: Blobs;
  readonly input: Blobs;
  readonly memberType: MemberType;
  readonly object: DataObject<typeof MembersBoundTo.schema>;

  constructor(collection: Blobs, input: Blobs) {
    requireInputFitting(collection, input);
    super([collection, input]);
    this.collection = collection;
    this.input = input;
    this.memberType = collection.query.memberType;
    this.object = encodeObject(MembersBoundTo.schema, {
      collection: linkTo(collection.query.object),
      input: linkTo(input.query.object),
    });
  }

  collectionLinkedAt(_field: string): undefined {
    return undefined;
  }
}

export { ClosureOf, Input, MembersBoundTo };

export const inputOf = <M extends Blob>(memberType: MemberType<M>): CollectionOf<M> =>
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: the collection is of the class that the type tells, and the types tell that class of the members of the type.
  collectionOfType(memberType, new Input(memberType)) as CollectionOf<M>;

export const closureOf = (collection: Blobs): Blobs => new Blobs(new ClosureOf(collection));

export const membersBoundTo = <C extends Blobs>(collection: C, input: Blobs): ClassOf<C> =>
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: the members are those the collection gives of another input, which are of its class.
  collectionLike(collection, new MembersBoundTo(collection, input)) as ClassOf<C>;
