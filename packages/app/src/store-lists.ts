import { type Collection, heldBlobs, heldObjects, recordedStatements } from "@estoc/collection";
import {
  type EncodedObject,
  encodeObject,
  type Link,
  LinkValue,
  namedSchemaOf,
  type Schema,
  schemaOf,
  type ValueMap,
} from "@estoc/object";
import { integer, link, optional, schema } from "@estoc/schema";
import type { Store } from "@estoc/store";
import { type List, listOf, stretchIn } from "./list.ts";

async function heldBytesOf(store: Store, blob: Link<unknown>): Promise<Uint8Array> {
  const bytes = await store.get(blob);
  if (bytes === undefined) throw new Error(`the store lists ${blob} and does not hold it`);
  return bytes;
}

/** must: `rowOf` says what the blob of its link alone tells, so a page is made from its own blobs alone. */
function listInWrittenOrder<F extends ValueMap>(
  name: string,
  rowSchema: Schema<F>,
  members: Collection,
  rowOf: (link: Link<unknown>, bytes: Uint8Array) => F,
): List<F> {
  return {
    name,
    rowSchema,
    order: [],
    async page(store, snapshot, start, limit) {
      const shownMembers = members.boundTo(snapshot);
      const rowCount = await shownMembers.memberCount();
      const stretch = stretchIn(rowCount, start, limit);
      const rows: Uint8Array[] = [];
      for (const link of await shownMembers.membersFrom(stretch.start, stretch.count)) {
        rows.push(encodeObject(rowSchema, rowOf(link, await heldBytesOf(store, link))).bytes);
      }
      return { start: stretch.start, rowCount, blobCount: snapshot.blobCount, rows };
    },
  };
}

export const recordedStatementSchema = schema("Recorded Statement", {
  statement: link<EncodedObject>(),
  schema: link<Schema>(),
});

const recordsList = listInWrittenOrder("Records", recordedStatementSchema, recordedStatements, (statement, bytes) => ({
  statement: new LinkValue(statement),
  schema: new LinkValue(schemaOf(bytes)),
}));

export const heldBlobSchema = schema("Held Blob", { blob: link(), size: integer(), schema: optional(link<Schema>()) });

const blobsList = listInWrittenOrder("Blobs", heldBlobSchema, heldBlobs, (blob, bytes) => {
  const schema = namedSchemaOf(bytes);
  return {
    blob: new LinkValue(blob),
    size: bytes.length,
    ...(schema === undefined ? {} : { schema: new LinkValue(schema) }),
  };
});

export const heldLinkSchema = schema("Held Link", { target: link(), source: link() });

export const heldLinks = heldObjects
  .rowsJoinedAtLinksOf("object", heldBlobs)
  .rowsTaking(heldLinkSchema)
  .field("target", "right")
  .fieldAt("source", "left", "object")
  .rows();

export const storeLists: readonly List[] = [
  recordsList,
  blobsList,
  listOf(heldObjects, "Schemas", ["schema", "object"]),
  listOf(heldLinks, "Links", ["target", "source"]),
];
