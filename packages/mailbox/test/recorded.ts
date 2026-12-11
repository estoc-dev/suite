import type { CollectionQueryable } from "@estoc/collection";
import { recordedStatements } from "@estoc/collection";
import { type Link, readObjectNaming } from "@estoc/object";
import { writtenObjectSchema } from "@estoc/task";

export async function recordedIn(queryable: CollectionQueryable): Promise<Link<unknown>[]> {
  const links: Link<unknown>[] = [];
  for (const statement of await queryable.sourceAt(await queryable.store.snapshot()).membersOf(recordedStatements)) {
    links.push(
      (await readObjectNaming(queryable.store, statement, writtenObjectSchema))?.data.object.link ?? statement,
    );
  }
  return links;
}
