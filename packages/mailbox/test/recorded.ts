import { type CollectionQueryable, recordedStatements } from "@estoc/collection";
import { type Link, readObjectNaming } from "@estoc/object";
import { writtenObjectSchema } from "@estoc/task";

export async function recordedIn(queryable: CollectionQueryable): Promise<Link<unknown>[]> {
  const links: Link<unknown>[] = [];
  for (const statement of await recordedStatements
    .boundTo(queryable.collectionOf(await queryable.store.snapshot()))
    .members()) {
    links.push(
      (await readObjectNaming(queryable.store, statement, writtenObjectSchema))?.data.object.link ?? statement,
    );
  }
  return links;
}
