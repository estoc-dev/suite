import type { Link } from "@estoc/object";
import { type Queryable, QueryableSnapshot } from "@estoc/query";
import { linksIn } from "../../query/test/links-read.ts";
import { readRows } from "../../query/test/read-rows.ts";
import { statements } from "../src/index.ts";

export const statementLinksIn = (queryable: Queryable): Promise<Link<unknown>[]> => linksIn(queryable, statements);

export async function statementLinksAt(queryable: Queryable, revision: number): Promise<Link<unknown>[]> {
  const snapshot = new QueryableSnapshot(queryable, await queryable.store.snapshotAt(revision));
  return (await readRows(snapshot, statements.linkRows())).map(({ data }) => data.link.link).sort();
}
