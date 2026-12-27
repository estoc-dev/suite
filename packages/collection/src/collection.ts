import type { Blob, Link } from "@estoc/object";

export class Collection<T extends Blob> implements Iterable<T> {
  readonly #members: ReadonlyMap<Link<unknown>, T>;

  constructor(members: Iterable<T>) {
    this.#members = new Map(Array.from(members, (member) => [member.link, member]));
  }

  get size(): number {
    return this.#members.size;
  }

  get(link: Link<unknown>): T | undefined {
    return this.#members.get(link);
  }

  [Symbol.iterator](): Iterator<T> {
    return this.#members.values();
  }
}
