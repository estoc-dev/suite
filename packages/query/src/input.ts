import { type Closed, Collection } from "@estoc/collection";
import { type Blob, type DataObject, encodeObject } from "@estoc/object";
import { link, schema, unixMilliseconds } from "@estoc/schema";
import { CollectionNode } from "./collection-node.ts";
import { collectDefinitions } from "./definitions.ts";
import { blobType, type MemberType, rowType } from "./member-type.ts";
import { Query, type QueryOf, queryOfType, RowQuery } from "./queries.ts";
import { readLinkedMemberType, readLinkedQuery } from "./read-query.ts";

/**
 * why: a query reads the members of one input, so each of these in a query stands for the same members, and its type
 * tells what the query takes them to be there.
 */
class Input extends CollectionNode<typeof Input.schema> {
  static readonly schema = schema("Input", { memberType: link() });

  static async read(object: Input["object"]): Promise<Query> {
    const { data } = object;
    return inputOf(await readLinkedMemberType(object, data.memberType));
  }

  readonly of = "input";
  readonly memberType: MemberType;
  readonly object: DataObject<typeof Input.schema>;

  constructor(memberType: MemberType) {
    super([]);
    this.memberType = memberType;
    this.object = encodeObject(Input.schema, { memberType: memberType.object });
  }

  collectionLinkedAt(_field: string): undefined {
    return undefined;
  }
}

export const arrivalSchema = schema("Arrival", { object: link(), at: unixMilliseconds() });

/**
 * why: when a blob came in is told by what gives the input, of each blob that the input holds, and by no object among
 * its members, which holds what whoever wrote it chose to say.
 */
class Arrivals extends CollectionNode<typeof Arrivals.schema> {
  static readonly schema = schema("Arrivals", {});

  static read(): RowQuery<typeof arrivalSchema> {
    return arrivalRows();
  }

  readonly of = "arrivals";
  readonly memberType: MemberType = rowType(arrivalSchema);
  readonly object: DataObject<typeof Arrivals.schema> = encodeObject(Arrivals.schema, {});

  constructor() {
    super([]);
  }

  collectionLinkedAt(_field: string): undefined {
    return undefined;
  }
}

class ClosureOf extends CollectionNode<typeof ClosureOf.schema> {
  static readonly schema = schema("Closure Of", { collection: link() });

  static async read(object: ClosureOf["object"]): Promise<Query> {
    const { data } = object;
    return closureOf(await readLinkedQuery(object, data.collection));
  }

  readonly of = "closureOf";
  readonly collection: Query;
  readonly memberType = blobType;
  readonly object: DataObject<typeof ClosureOf.schema>;

  constructor(collection: Query) {
    super([collection]);
    this.collection = collection;
    this.object = encodeObject(ClosureOf.schema, { collection: collection.node.object });
  }

  collectionLinkedAt(_field: string): undefined {
    return undefined;
  }
}

const collectInputs = (query: Query): Query[] =>
  collectDefinitions(query).filter((definition): definition is Query => definition.node.of === "input");

export const isInputFitting = (query: Query, input: Query): boolean =>
  collectInputs(query).every(({ memberType }) => input.memberType.fits(memberType));

export interface InputRead {
  readonly input: Query;
  readonly members: Collection<Blob>;
}

/**
 * why: each input of the query is read as its type before any of the query is, so whether the members are of the types
 * told is settled apart from which of them the query comes to follow.
 */
export async function readInputsOf(query: Query, closed: Closed<Collection<Blob>>): Promise<InputRead[]> {
  const roots = await closed.readRoots();
  return Array.fromAsync(collectInputs(query), async (input) => ({
    input,
    members: new Collection(await Array.fromAsync(roots, (root) => input.memberType.readMember(root))),
  }));
}

export { Arrivals, ClosureOf, Input };

export const arrivalRows = (): RowQuery<typeof arrivalSchema> => new RowQuery(new Arrivals(), arrivalSchema);

export const inputOf = <M extends Blob>(memberType: MemberType<M>): QueryOf<M> =>
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: the query is of the class that the type tells, and the types tell that class of the members of the type.
  queryOfType(memberType, new Input(memberType)) as QueryOf<M>;

export const closureOf = (collection: Query): Query => new Query(new ClosureOf(collection));
