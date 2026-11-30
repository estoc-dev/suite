import { type Link, readObjectNaming } from "@estoc/object";
import { recordedStatements, type Store, writtenObjectSchema } from "@estoc/store";

export async function recordedIn(store: Store): Promise<Link<unknown>[]> {
  const links: Link<unknown>[] = [];
  for (const statement of await recordedStatements.boundTo(await store.snapshot()).members()) {
    links.push((await readObjectNaming(store, statement, writtenObjectSchema))?.data.object.link ?? statement);
  }
  return links;
}
