import { joined, type Sql, sql } from "@estoc/store/sqlite";
import type { ClosedCollection } from "./closed-collection.ts";
import { columnOf, holdsFields } from "./columns.ts";
import { sqlBlobsOf } from "./object-functions.ts";

/**
 * why: a member that the snapshot holds is read of the snapshot, so each member is told by its link alone. The
 * bytes are told of the rows that hold their fields here, and of the blobs that close the members and that the
 * snapshot lacks.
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
