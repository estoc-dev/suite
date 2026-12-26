import type { Link } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { linksIn } from "../../query/test/links-read.ts";
import { statements } from "../src/index.ts";

export const statementLinksIn = (queryable: Queryable): Promise<Link<unknown>[]> => linksIn(queryable, statements);
