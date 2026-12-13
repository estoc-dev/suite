import type { Bytes, Link } from "@estoc/object";
import { type Collection, heldBlobs, type Queryable, QueryableSnapshot, recordedStatements } from "../src/index.ts";

/** why: the rows come in no order, so the links are sorted, and a test compares them with links it sorts. */
export const linksIn = async (queryable: Queryable, links: Collection<Bytes<unknown>>): Promise<Link<unknown>[]> =>
  (await new QueryableSnapshot(queryable, await queryable.store.snapshot()).rowsOf(links.linkRows()))
    .map(({ data }) => data.link.link)
    .sort();

export const heldLinksIn = (queryable: Queryable): Promise<Link<unknown>[]> => linksIn(queryable, heldBlobs);

export const recordedStatementsIn = (queryable: Queryable): Promise<Link<unknown>[]> =>
  linksIn(queryable, recordedStatements);
