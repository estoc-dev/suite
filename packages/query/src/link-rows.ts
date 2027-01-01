import { type DataObject, encodeObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { type LinkRowSchema, linkSchema } from "./blob-rows.ts";
import { CollectionNode } from "./collection-node.ts";
import { type MemberType, RowType } from "./member-type.ts";
import { type MemberOf, type Query, RowQuery } from "./queries.ts";
import { readLinkedQuery } from "./read-query.ts";

/** why: a row for each member, so that a collection of members that hold no fields is ordered and joined by the link. */
export class LinkRows extends CollectionNode<typeof LinkRows.schema> {
  static readonly schema = schema("Link Rows", { collection: link() });

  static async read(object: LinkRows["object"]): Promise<RowQuery<LinkRowSchema>> {
    const { data } = object;
    return new RowQuery(new LinkRows(await readLinkedQuery(object, data.collection)), linkSchema());
  }

  readonly of = "linkRows";
  readonly collection: Query;
  readonly memberType: MemberType;
  readonly object: DataObject<typeof LinkRows.schema>;

  constructor(collection: Query) {
    super([collection]);
    this.collection = collection;
    this.memberType = new RowType(linkSchema(), [["link", collection.node.memberType]]);
    this.object = encodeObject(LinkRows.schema, { collection: collection.node.object });
  }

  collectionLinkedAt(field: string): Query | undefined {
    return field === "link" ? this.collection : undefined;
  }
}

export const linkRows = <C extends Query>(collection: C): RowQuery<LinkRowSchema<MemberOf<C>>> =>
  new RowQuery(new LinkRows(collection), linkSchema<MemberOf<C>>());
