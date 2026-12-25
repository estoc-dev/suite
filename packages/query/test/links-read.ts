import type { Link } from "@estoc/object";
import { type Blobs, heldBlobs, type Queryable, QueryableSnapshot, roots } from "../src/index.ts";

/** why: the rows come in no order, so the links are sorted, and a test compares them with links it sorts. */
export const linksIn = async (queryable: Queryable, blobs: Blobs): Promise<Link<unknown>[]> =>
  (await new QueryableSnapshot(queryable, await queryable.store.snapshot()).rowsOf(blobs.linkRows()))
    .map(({ data }) => data.link.link)
    .sort();

export const heldLinksIn = (queryable: Queryable): Promise<Link<unknown>[]> => linksIn(queryable, heldBlobs);

export const rootLinksIn = (queryable: Queryable): Promise<Link<unknown>[]> => linksIn(queryable, roots);
