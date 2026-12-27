import { type DataObject, encodeObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { CollectionNode } from "./collection-node.ts";
import type { MemberFunction } from "./member-functions.ts";
import type { MemberType } from "./member-type.ts";
import type { Query } from "./queries.ts";
import { readLinkedFunction, readLinkedQuery } from "./read-query.ts";

export class MembersOf extends CollectionNode<typeof MembersOf.schema> {
  static readonly schema = schema("Members Of", { collection: link(), function: link() });

  static async read(object: MembersOf["object"]): Promise<Query> {
    const { data } = object;
    return (await readLinkedFunction(object, data.function)).membersOf(await readLinkedQuery(object, data.collection));
  }

  readonly of = "membersOf";
  readonly collection: Query;
  readonly memberFunction: MemberFunction;
  readonly memberType: MemberType;
  readonly object: DataObject<typeof MembersOf.schema>;

  constructor(collection: Query, memberFunction: MemberFunction) {
    super([collection]);
    this.collection = collection;
    this.memberFunction = memberFunction;
    this.memberType = memberFunction.typeGivenOf(collection.node.memberType);
    this.object = encodeObject(MembersOf.schema, {
      collection: collection.node.object,
      function: memberFunction.object,
    });
  }

  collectionLinkedAt(_field: string): undefined {
    return undefined;
  }
}
