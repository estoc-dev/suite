import { type DataObject, encodeObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import type { Blobs } from "./collection.ts";
import { collectionAt, functionAt } from "./collection-at.ts";
import { CollectionDerivation } from "./collection-derivation.ts";
import { linkTo } from "./links.ts";
import type { MemberFunction } from "./member-functions.ts";
import type { MemberType } from "./member-type.ts";

export class MembersOf extends CollectionDerivation<typeof MembersOf.schema> {
  static readonly schema = schema("Members Of", { collection: link(), function: link() });

  static async read(object: MembersOf["object"]): Promise<Blobs> {
    const { data } = object;
    return (await functionAt(data.function)).membersOf(await collectionAt(data.collection));
  }

  readonly of = "membersOf";
  readonly collection: Blobs;
  readonly memberFunction: MemberFunction;
  readonly memberType: MemberType;
  readonly object: DataObject<typeof MembersOf.schema>;

  constructor(collection: Blobs, memberFunction: MemberFunction) {
    super([collection]);
    this.collection = collection;
    this.memberFunction = memberFunction;
    this.memberType = memberFunction.typeGivenOf(collection.query.memberType);
    this.object = encodeObject(MembersOf.schema, {
      collection: linkTo(collection.query.object),
      function: linkTo(memberFunction.object),
    });
  }

  collectionLinkedAt(_field: string): undefined {
    return undefined;
  }
}
