import type { Link } from "@estoc/object";
import { heldBlobs, type Query, type Queryable, QueryableSnapshot, roots } from "../src/index.ts";
import { readRows } from "./read-rows.ts";

/** why: the rows come in no order, so the links are sorted, and a test compares them with links it sorts. */
export const linksIn = async (queryable: Queryable, blobs: Query): Promise<Link<unknown>[]> =>
  (await readRows(new QueryableSnapshot(queryable, await queryable.store.snapshot()), blobs.linkRows()))
    .map(({ data }) => data.link.link)
    .sort();

export const heldLinksIn = (queryable: Queryable): Promise<Link<unknown>[]> => linksIn(queryable, heldBlobs);

export const rootLinksIn = (queryable: Queryable): Promise<Link<unknown>[]> => linksIn(queryable, roots);
