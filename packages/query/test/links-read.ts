import type { Link } from "@estoc/object";
import { heldBlobs, type Query, type Queryable, QueryableSnapshot, roots } from "../src/index.ts";
import { readRows } from "./read-rows.ts";

/** why: the rows come in no order, so the links are sorted, and a test compares them with links it sorts. */
export const readLinks = async (queryable: Queryable, blobs: Query): Promise<Link<unknown>[]> =>
  (await readRows(new QueryableSnapshot(queryable, await queryable.store.readHead()), blobs.linkRows()))
    .map(({ data }) => data.link.link)
    .sort();

export const readHeldLinks = (queryable: Queryable): Promise<Link<unknown>[]> => readLinks(queryable, heldBlobs);

export const readRootLinks = (queryable: Queryable): Promise<Link<unknown>[]> => readLinks(queryable, roots);
