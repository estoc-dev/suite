import { type Link, readObjectNaming } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { writtenObjectSchema } from "@estoc/task";
import { recordedStatementsIn } from "../../query/test/links-read.ts";

export async function recordedIn(queryable: Queryable): Promise<Link<unknown>[]> {
  const links: Link<unknown>[] = [];
  for (const statement of await recordedStatementsIn(queryable)) {
    links.push(
      (await readObjectNaming(queryable.store, statement, writtenObjectSchema))?.data.object.link ?? statement,
    );
  }
  return links.sort();
}
