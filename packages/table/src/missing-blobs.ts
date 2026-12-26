import { joined, type Sql, sql } from "@estoc/store/sqlite";
import type { ClosedCollection } from "./closed-collection.ts";
import { columnOf, holdsFields } from "./columns.ts";
import { sqlBlobsOf } from "./object-functions.ts";

/**
 * why: the members are told by their links apart from the bytes, as one held as its link alone has no bytes here,
 * and is read of the snapshot or of the blobs that the snapshot lacks.
 */
export function sqlMembersAndMissingBlobs({ collection, rows, sqlMissingBlobs }: ClosedCollection): Sql {
  const blobs = holdsFields(collection) ? [sqlBlobsOf(collection.rowSchema, rows), sqlMissingBlobs] : [sqlMissingBlobs];
  return joined(
    [
      sql`SELECT 1 AS isMember, ${columnOf()} AS link, NULL AS bytes FROM (${rows})`,
      ...blobs.map((each) => sql`SELECT 0 AS isMember, link, bytes FROM (${each})`),
    ],
    " UNION ALL ",
  );
}
