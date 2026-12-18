import { type Blob, type DataObject, encodeObject, type Link, LinkValue, type Reader, readObject } from "@estoc/object";
import { type DataOf, link, optional, schema } from "@estoc/schema";

export const lineageNodeSchema = schema("Lineage Node", {
  previous: optional(link<LineageNodeObject>()),
  item: link(),
});

export type LineageNodeData = DataOf<typeof lineageNodeSchema>;

export interface LineageNodeObject extends DataObject<LineageNodeData> {}

/**
 * must: anyone builds a lineage, of their own items or anyone's, and nothing in it says who may
 * append to it or which head is current: the program chooses which head to take.
 */
export class Lineage {
  readonly first: LineageNodeObject;
  readonly head: LineageNodeObject;
  readonly nodes: readonly LineageNodeObject[];
  readonly items: readonly Link<unknown>[];
  readonly blobs: readonly Blob[];

  /** must: `before` runs from the first node to the one `head` names as previous, each naming the one before it. */
  constructor(before: readonly LineageNodeObject[], head: LineageNodeObject) {
    this.first = before[0] ?? head;
    this.head = head;
    this.nodes = [...before, head];
    this.items = this.nodes.map((node) => node.data.item.link);
    this.blobs = [...this.nodes, ...lineageNodeSchema.blobs];
  }

  static startingWith(item: { readonly link: Link<unknown> }): Lineage {
    return new Lineage([], encodeObject(lineageNodeSchema, { item: new LinkValue(item.link) }));
  }

  appending(item: { readonly link: Link<unknown> }): Lineage {
    return new Lineage(
      this.nodes,
      encodeObject(lineageNodeSchema, { previous: new LinkValue(this.head.link), item: new LinkValue(item.link) }),
    );
  }
}

export async function readLineage(link: Link<LineageNodeObject>, reader: Reader): Promise<Lineage> {
  const head = await readObject(reader, link, lineageNodeSchema);
  // why: a node names the one before it by its hash, so the nodes do not loop back.
  const before: LineageNodeObject[] = [];
  for (let node = head; node.data.previous !== undefined; ) {
    node = await readObject(reader, node.data.previous.link, lineageNodeSchema);
    before.push(node);
  }
  return new Lineage(before.reverse(), head);
}
