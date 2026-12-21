import { type DataObject, encodeObject, type SchemaObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import type { Blobs, Rows } from "./collection.ts";
import { collectionAt, functionAt } from "./collection-at.ts";
import { CollectionDerivation } from "./collection-derivation.ts";
import { collectionsGivingMembersOf, collectionsOnce } from "./collections-giving-rows.ts";
import { linkTo } from "./links.ts";
import type { MemberFunction } from "./member-functions.ts";

export class MembersOf extends CollectionDerivation<typeof MembersOf.schema> {
  static readonly schema = schema("Members Of", { collection: link(), function: link() });

  static async read(object: MembersOf["object"]): Promise<Blobs> {
    const { data } = object;
    return (await functionAt(object, data.function.link)).membersOf(await collectionAt(object, data.collection.link));
  }

  readonly of = "membersOf";
  readonly collection: Blobs;
  readonly memberFunction: MemberFunction;
  readonly object: DataObject<typeof MembersOf.schema>;

  constructor(collection: Blobs, memberFunction: MemberFunction) {
    super([collection]);
    this.collection = collection;
    this.memberFunction = memberFunction;
    this.object = encodeObject(MembersOf.schema, {
      collection: linkTo(collection.query.object),
      function: linkTo(memberFunction.object),
    });
  }

  collectionLinkedAt(_field: string): undefined {
    return undefined;
  }

  /**
   * why: a held object links to the member it is given of, and names the schema of that member, which is no
   * row. Members of the other functions are the members they are given of.
   */
  collectionsGivingRowsLinkedAt(field: string): readonly Rows<SchemaObject>[] {
    const collections = collectionsGivingMembersOf(this.collection);
    if (this.memberFunction.of === "heldObjectOfObject") return field === "object" ? collections : [];
    return collectionsOnce(collections.flatMap(({ query }) => query.collectionsGivingRowsLinkedAt(field)));
  }

  override get collectionsGivingMembers(): readonly Rows<SchemaObject>[] {
    return this.memberFunction.of === "heldObjectOfObject" ? [] : collectionsGivingMembersOf(this.collection);
  }
}
