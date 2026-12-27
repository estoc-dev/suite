import { type Closed, Collection } from "@estoc/collection";
import { type Blob, type DataObject, encodeObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { CollectionNode } from "./collection-node.ts";
import { collectDefinitions } from "./definitions.ts";
import { linkTo } from "./links.ts";
import { blobType, type MemberType } from "./member-type.ts";
import { Query, type QueryOf, queryOfType } from "./queries.ts";
import { memberTypeAt, queryAt } from "./query-at.ts";

/**
 * why: a query reads one input, so each of these in a query stands for the same members, and its type tells what the
 * query takes them to be there.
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

const collectInputs = (query: Query): Query[] =>
  collectDefinitions(query).filter((definition): definition is Query => definition.node.of === "input");

export function requireInputFitting(query: Query, input: Query): void {
  if (!collectInputs(query).every(({ memberType }) => input.memberType.fits(memberType)))
    throw new Error("a query is given an input of members that are not of a type it reads its input as");
}

export interface InputRead {
  readonly input: Query;
  readonly members: Collection<Blob>;
}

/**
 * why: each input of the query is read as its type before any of the query is, so whether the members are of the types
 * told is settled apart from which of them the query comes to follow.
 */
export async function readInputsOf(query: Query, closed: Closed<Collection<Blob>>): Promise<InputRead[]> {
  const roots = [...(await closed.readRoots())];
  return Promise.all(
    collectInputs(query).map(async (input) => ({
      input,
      members: new Collection(await Promise.all(roots.map((root) => input.memberType.readMember(root)))),
    })),
  );
}

export { ClosureOf, Input };

export const inputOf = <M extends Blob>(memberType: MemberType<M>): QueryOf<M> =>
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: the query is of the class that the type tells, and the types tell that class of the members of the type.
  queryOfType(memberType, new Input(memberType)) as QueryOf<M>;

export const closureOf = (collection: Query): Query => new Query(new ClosureOf(collection));
