import {
  type Blob,
  DataObject,
  encodeObject,
  type Link,
  Model,
  type Reader,
  Reference,
  readObject,
  type TaggedObject,
} from "@estoc/object";
import { link, optional, schema } from "@estoc/schema";

export const lineageNodeSchema = schema("Lineage Node", {
  previous: optional(link<LineageNodeObject>()),
  item: link(),
});

export interface LineageNodeObject extends DataObject<typeof lineageNodeSchema> {}

/**
 * must: anyone builds a lineage, of their own items or anyone's, and nothing in it says who may
 * append to it or which head is current: the program chooses which head to take.
 */
export class Lineage extends Model<typeof lineageNodeSchema> {
  readonly previous: Lineage | undefined;

  constructor(object: LineageNodeObject, previous: Lineage | undefined) {
    super(object);
    if (object.type !== lineageNodeSchema.link) {
      throw new Error(`${object.link} is written to ${object.type}, not to ${lineageNodeSchema.link}`);
    }
    if (object.data.previous?.link !== previous?.link) {
      throw new Error(`${object.link} does not follow ${previous?.link}`);
    }
    this.previous = previous;
  }

  static startingWith(item: Blob): Lineage {
    return new Lineage(encodeObject(lineageNodeSchema, { item: Reference.fromBlob(item) }), undefined);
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

  appending(item: Blob): Lineage {
    return new Lineage(
      encodeObject(lineageNodeSchema, { previous: Reference.fromBlob(this.object), item: Reference.fromBlob(item) }),
      this,
    );
  }
}

export async function readLineage(object: TaggedObject, scope?: Reader): Promise<Lineage> {
  const head = new DataObject(object, lineageNodeSchema);
  const { previous } = head.data;
  // why: a node names the one before it by its hash, so the nodes do not loop back.
  return new Lineage(
    head,
    previous === undefined ? undefined : await readLineage(await readObject(previous, scope), scope),
  );
}
