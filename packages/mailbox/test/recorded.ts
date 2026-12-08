import { type Link, readObjectNaming } from "@estoc/object";
import { type Queryable, recordedStatements, writtenObjectSchema } from "@estoc/store";

export async function recordedIn(queryable: Queryable): Promise<Link<unknown>[]> {
  const links: Link<unknown>[] = [];
  for (const statement of await recordedStatements.boundTo(await queryable.snapshot()).members()) {
    links.push(
      (await readObjectNaming(queryable.store, statement, writtenObjectSchema))?.data.object.link ?? statement,
    );
  }
  return links;
}
