import { type MtAiValue, SequenceEvents } from "cbor2";
import type { Link } from "./link.ts";
import { linkOf, linkTag, objectTag } from "./value-encoding.ts";

const byteStringType = 2;
const textStringType = 3;
const arrayType = 4;
const mapType = 5;
const tagType = 6;
const simpleOrFloatType = 7;
const indefiniteLength = 31;

/**
 * why: the data of an object nests in so many arrays, maps and tags at most, so that whether bytes are an
 * object, and which links they hold, turn on the bytes alone and not on the stack left to read them.
 */
export const nestingLimit = 256;

export class NotAnObject extends Error {
  override readonly name = "NotAnObject";
}

function isBreak([type, info]: MtAiValue): boolean {
  return type === simpleOrFloatType && info === indefiniteLength;
}

function endOf([type, info, , offset, length]: MtAiValue): number {
  const headLength = info < 24 || info === indefiniteLength ? 1 : 1 + 2 ** (info - 24);
  const isDefiniteString = (type === byteStringType || type === textStringType) && info !== indefiniteLength;
  return offset + headLength + (isDefiniteString ? Number(length) : 0);
}

function joined(chunks: readonly Uint8Array[]): Uint8Array {
  const bytes = new Uint8Array(chunks.reduce((length, chunk) => length + chunk.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
}

/**
 * why: the bytes are read as events in their order, and not decoded to values, as two keys of a map that
 * CBOR tells apart, such as 1 and 1.0, are one key of a JavaScript map, whose links would be lost.
 */
class ObjectReader {
  readonly #events: SequenceEvents;
  #end = 0;

  constructor(bytes: Uint8Array) {
    // why: no depth is set for cbor2, as `nestingLimit` stops the reading before cbor2 nests further.
    this.#events = new SequenceEvents(bytes, { maxDepth: Number.POSITIVE_INFINITY });
  }

  get end(): number {
    return this.#end;
  }

  next(): MtAiValue {
    const event = this.#events.read();
    if (event === undefined) throw new Error("the bytes end inside an item");
    this.#end = endOf(event);
    return event;
  }

  isTag(tag: number): boolean {
    const [type, , value] = this.next();
    return type === tagType && value === tag;
  }

  linkAfterTag(): Link<unknown> {
    const [type, info, value] = this.next();
    if (type !== byteStringType) throw new Error("a link is the 32 bytes of a SHA-256");
    if (info !== indefiniteLength) return linkOf(value);
    const chunks: Uint8Array[] = [];
    for (let event = this.next(); !isBreak(event); event = this.next()) chunks.push(event[2] as Uint8Array);
    return linkOf(joined(chunks));
  }

  linksInItem(): Link<unknown>[] {
    const links: Link<unknown>[] = [];
    // why: kept in an array and not on the call stack, so that how deep the data nests is bounded by `nestingLimit` alone.
    const itemsLeft: number[] = [];
    for (let left: number | undefined = 1; left !== undefined; left = itemsLeft.pop()) {
      if (left === 0) continue;
      const event = this.next();
      const [type, info, value] = event;
      if (isBreak(event)) {
        if (left !== Number.POSITIVE_INFINITY) throw new Error("a break ends an item of indefinite length alone");
        continue;
      }
      itemsLeft.push(left - 1);
      if (type === tagType && value === linkTag) links.push(this.linkAfterTag());
      else if (type === tagType) itemsLeft.push(1);
      else if (type === arrayType) itemsLeft.push(Number(value));
      else if (type === mapType) itemsLeft.push(2 * Number(value));
      else if (info === indefiniteLength) itemsLeft.push(Number.POSITIVE_INFINITY);
      if (itemsLeft.length - 1 > nestingLimit)
        throw new Error(`the data of an object nests at most ${nestingLimit} deep`);
    }
    return links;
  }
}

interface ObjectAtStart {
  readonly descriptor: Link<unknown>;
  readonly links: readonly Link<unknown>[];
  readonly length: number;
}

export function objectAtStartOf(bytes: Uint8Array): ObjectAtStart {
  try {
    const reader = new ObjectReader(bytes);
    if (!reader.isTag(objectTag)) throw new Error("a blob of the object format is an object");
    const [type, info, count] = reader.next();
    const isIndefinite = info === indefiniteLength;
    if (type !== arrayType || (!isIndefinite && count !== 2))
      throw new Error("an object is its descriptor and its data");
    if (!reader.isTag(linkTag)) throw new Error("an object names its descriptor by link");
    const descriptor = reader.linkAfterTag();
    const links = [descriptor, ...reader.linksInItem()];
    if (isIndefinite && !isBreak(reader.next())) throw new Error("an object is its descriptor and its data");
    return { descriptor, links, length: reader.end };
  } catch (cause) {
    throw new NotAnObject("the bytes are not an object", { cause });
  }
}
