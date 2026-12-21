import { type Link, objectFitting } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { writtenObjectSchema } from "@estoc/task";
import { recordedStatementsIn } from "../../query/test/links-read.ts";

export async function recordedIn(queryable: Queryable): Promise<Link<unknown>[]> {
  const links: Link<unknown>[] = [];
  for (const statement of await recordedStatementsIn(queryable)) {
    links.push(
      (await objectFitting(await (await queryable.store.snapshot()).readObject(statement), writtenObjectSchema))?.data
        .object.link ?? statement,
    );
  }
  return links.sort();
}
