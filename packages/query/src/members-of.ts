import { type Blob, type DataObject, encodeObject, type Reader } from "@estoc/object";
import { type DataOf, link, schema } from "@estoc/schema";
import type { Blobs } from "./collection.ts";
import { collectionAt, functionAt } from "./collection-at.ts";
import { CollectionDerivation } from "./collection-derivation.ts";
import { linkTo } from "./links.ts";
import type { MemberFunction } from "./member-functions.ts";

export class MembersOf extends CollectionDerivation<DataOf<typeof MembersOf.schema>> {
  static readonly schema = schema("Members Of", { collection: link(), function: link() });

  static async read({ data }: MembersOf["object"], reader: Reader): Promise<Blobs> {
    return (await functionAt(reader, data.function.link)).membersOf(await collectionAt(reader, data.collection.link));
  }

  readonly of = "membersOf";
  readonly collection: Blobs;
  readonly memberFunction: MemberFunction;
  readonly object: DataObject<DataOf<typeof MembersOf.schema>>;

  constructor(collection: Blobs, memberFunction: MemberFunction) {
    super([collection]);
    this.collection = collection;
    this.memberFunction = memberFunction;
    this.object = encodeObject(MembersOf.schema, {
      collection: linkTo(collection.query.object),
      function: linkTo(memberFunction.object),
    });
  }

  protected override get parameterBlobs(): readonly Blob<unknown>[] {
    return this.memberFunction.blobs;
  }

  collectionLinkedAt(_field: string): undefined {
    return undefined;
  }
}
