import type { Link } from "@estoc/object";
import {
  heldBlobs,
  type LinkData,
  type Queryable,
  QueryableSnapshot,
  type Rows,
  recordedStatements,
} from "../src/index.ts";

/** why: the rows come in no order, so the links are sorted, and a test compares them with links it sorts. */
export const linksIn = async (queryable: Queryable, links: Rows<LinkData>): Promise<Link<unknown>[]> =>
  (await new QueryableSnapshot(queryable, await queryable.store.snapshot()).rowsOf(links))
    .map(({ data }) => data.link.link)
    .sort();

export const heldLinksIn = (queryable: Queryable): Promise<Link<unknown>[]> => linksIn(queryable, heldBlobs);

export const recordedStatementsIn = (queryable: Queryable): Promise<Link<unknown>[]> =>
  linksIn(queryable, recordedStatements);
