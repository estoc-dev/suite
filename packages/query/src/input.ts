import { type Blob, type DataObject, encodeObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { CollectionNode } from "./collection-node.ts";
import type { Grouping } from "./groups.ts";
import { linkTo } from "./links.ts";
import { blobType, type MemberType } from "./member-type.ts";
import { Query, type QueryOf, queryOfType } from "./queries.ts";
import { memberTypeAt, queryAt } from "./query-at.ts";

/**
 * - why: a query reads one input, so each of these in a query stands for the same members, and its type tells
 *   what the query takes them to be there.
 * - must: give a queryable members that are of each type the query reads its input as.
 */
class Input extends CollectionNode<typeof Input.schema> {
  static readonly schema = schema("Input", { memberType: link() });

  static async read(object: Input["object"]): Promise<Query> {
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

class ClosureOf extends CollectionNode<typeof ClosureOf.schema> {
  static readonly schema = schema("Closure Of", { collection: link() });

  static async read(object: ClosureOf["object"]): Promise<Query> {
    const { data } = object;
    return closureOf(await queryAt(data.collection));
  }

  readonly of = "closureOf";
  readonly collection: Query;
  readonly memberType = blobType;
  readonly object: DataObject<typeof ClosureOf.schema>;

  constructor(collection: Query) {
    super([collection]);
    this.collection = collection;
    this.object = encodeObject(ClosureOf.schema, { collection: linkTo(collection.node.object) });
  }

  collectionLinkedAt(_field: string): undefined {
    return undefined;
  }
}

/**
 * why: the rows of a group are given where the rows of each group are, of the input read there, so what reads
 * them elsewhere reads them of no input.
 */
function typesReadOfInput(dependency: Query | Grouping): MemberType[] {
  const { node } = dependency;
  if (node.of === "input") return [node.memberType];
  return node.of === "rowsOfGroup" ? [] : node.dependencies.flatMap(typesReadOfInput);
}

export function requireTypeFitting(input: Query, typeRead: MemberType): void {
  if (!input.node.memberType.fits(typeRead))
    throw new Error("a query is given an input of members that are not of a type it reads its input as");
}

export function requireInputFitting(query: Query, input: Query): void {
  for (const typeRead of typesReadOfInput(query)) requireTypeFitting(input, typeRead);
}

export { ClosureOf, Input };

export const inputOf = <M extends Blob>(memberType: MemberType<M>): QueryOf<M> =>
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: the query is of the class that the type tells, and the types tell that class of the members of the type.
  queryOfType(memberType, new Input(memberType)) as QueryOf<M>;

export const closureOf = (collection: Query): Query => new Query(new ClosureOf(collection));
