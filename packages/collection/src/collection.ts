import type { Blob } from "@estoc/object";

export class Collection<T extends Blob> {
  readonly members: ReadonlyMap<T["link"], T>;

  constructor(members: Iterable<T>) {
    this.members = new Map(Array.from(members, (member) => [member.link, member]));
  }
}
