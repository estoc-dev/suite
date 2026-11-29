import { type Link, readObjectNaming } from "@estoc/object";
import { type Store, writtenObjectSchema } from "@estoc/store";

export async function recordedIn(store: Store): Promise<Link<unknown>[]> {
  const links: Link<unknown>[] = [];
  for await (const statement of store.records()) {
    links.push((await readObjectNaming(store, statement, writtenObjectSchema))?.data.object.link ?? statement);
  }
  return links;
}
