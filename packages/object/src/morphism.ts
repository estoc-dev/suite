import type { Closure } from "./closure.ts";
import type { Link } from "./link.ts";
import { DataObject } from "./object.ts";
import type { SchemaObject } from "./schema.ts";

/**
 * - must: `imageOf` reads its closure alone, and gives one closure the same image each time.
 * - must: anyone writes an object of the target, so an image is taken on no more trust than any such object, and work
 *   that others take on trust, such as verifying a signature, is done outside `imageOf`.
 */
export class Morphism<S extends SchemaObject, T extends SchemaObject> {
  readonly source: S;
  readonly target: T;
  readonly #imageOf: (root: DataObject<S>, closure: Closure) => Closure;

  constructor(source: S, target: T, imageOf: (root: DataObject<S>, closure: Closure) => Closure) {
    this.source = source;
    this.target = target;
    this.#imageOf = imageOf;
  }

  mapClosure(closure: Closure): Closure {
    const { root } = closure;
    if (root.type !== this.source.link)
      throw new Error(`${root.link} is written to ${root.type}, not to ${this.source.link}`);
    const image = this.#imageOf(new DataObject(root, this.source), closure);
    if (image.root.type !== this.target.link)
      throw new Error(`the image of ${root.link} is written to ${image.root.type}, not to ${this.target.link}`);
    return image;
  }

  followedBy<I extends SchemaObject, U extends SchemaObject>(
    this: Morphism<S, I>,
    next: Morphism<I, U>,
  ): Morphism<S, U> {
    if (next.source.link !== this.target.link)
      throw new Error(`a morphism from ${next.source.link} cannot follow one to ${this.target.link}`);
    return new Morphism(this.source, next.target, (_, closure) => next.mapClosure(this.mapClosure(closure)));
  }
}

export class Morphisms<T extends SchemaObject> {
  readonly target: T;
  // why: a function rather than the morphism, since morphisms from different schemas share no type.
  readonly #imagesBySource = new Map<Link<unknown>, (closure: Closure) => Closure>();

  constructor(target: T) {
    this.target = target;
  }

  adding<S extends SchemaObject>(morphism: Morphism<S, T>): Morphisms<T> {
    const { source } = morphism;
    if (morphism.target.link !== this.target.link)
      throw new Error(`the morphism from ${source.link} maps to ${morphism.target.link}, not to ${this.target.link}`);
    if (source.link === this.target.link)
      throw new Error(`${source.link} is the target, and the closure of its object is given as it is`);
    if (this.#imagesBySource.has(source.link)) throw new Error(`${source.link} is given two morphisms`);
    const added = new Morphisms(this.target);
    for (const [link, imageOf] of this.#imagesBySource) added.#imagesBySource.set(link, imageOf);
    added.#imagesBySource.set(source.link, (closure) => morphism.mapClosure(closure));
    return added;
  }

  mapClosure(closure: Closure): Closure {
    const { root } = closure;
    if (root.type === this.target.link) return closure;
    const imageOf = this.#imagesBySource.get(root.type);
    if (imageOf === undefined) throw new Error(`${root.type} is not a schema mapped here`);
    return imageOf(closure);
  }
}
