import {
  type Blob,
  blobsOf,
  type DataObject,
  encodeObject,
  type Link,
  LinkValue,
  Model,
  type Reader,
  readObject,
} from "@estoc/object";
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
export class Lineage extends Model<LineageNodeData> {
  readonly previous: Lineage | undefined;

  constructor(object: LineageNodeObject, previous: Lineage | undefined) {
    super(object);
    if (object.descriptor !== lineageNodeSchema.link) {
      throw new Error(`${object.link} is written to ${object.descriptor}, not to ${lineageNodeSchema.link}`);
    }
    if (object.data.previous?.link !== previous?.link) {
      throw new Error(`${object.link} does not follow ${previous?.link}`);
    }
    this.previous = previous;
  }

  static startingWith(item: { readonly link: Link<unknown> }): Lineage {
    return new Lineage(encodeObject(lineageNodeSchema, { item: new LinkValue(item.link) }), undefined);
  }

  get first(): LineageNodeObject {
    return this.previous?.first ?? this.object;
  }

  get nodes(): readonly LineageNodeObject[] {
    return [...(this.previous?.nodes ?? []), this.object];
  }

  get items(): readonly Link<unknown>[] {
    return this.nodes.map((node) => node.data.item.link);
  }

  get blobs(): readonly Blob[] {
    return blobsOf(this.object, this.previous?.blobs);
  }

  appending(item: { readonly link: Link<unknown> }): Lineage {
    return new Lineage(
      encodeObject(lineageNodeSchema, { previous: new LinkValue(this.link), item: new LinkValue(item.link) }),
      this,
    );
  }
}

export async function readLineage(link: Link<LineageNodeObject>, reader: Reader): Promise<Lineage> {
  const head = await readObject(reader, link, lineageNodeSchema);
  const { previous } = head.data;
  // why: a node names the one before it by its hash, so the nodes do not loop back.
  return new Lineage(head, previous === undefined ? undefined : await readLineage(previous.link, reader));
}
