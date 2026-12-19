import { Closure } from "./closure.ts";
import type { Link } from "./link.ts";
import { DataObject, type TaggedObject } from "./object.ts";
import type { SchemaObject } from "./schema.ts";
import type { ValueMap } from "./value.ts";

/**
 * - must: `imageOf` reads its closure alone, and gives one closure the same image each time.
 * - must: anyone writes an object of the target, so an image is taken on no more trust than any such object, and work
 *   that others take on trust, such as verifying a signature, is done outside `imageOf`.
 */
export class Morphism<F extends ValueMap, G extends ValueMap> {
  readonly source: SchemaObject<F>;
  readonly target: SchemaObject<G>;
  readonly #imageOf: (closure: Closure<DataObject<F>>) => Closure<DataObject<G>>;

  constructor(
    source: SchemaObject<F>,
    target: SchemaObject<G>,
    imageOf: (closure: Closure<DataObject<F>>) => Closure<DataObject<NoInfer<G>>>,
  ) {
    this.source = source;
    this.target = target;
    this.#imageOf = imageOf;
  }

  mapClosure(closure: Closure<DataObject<F>>): Closure<DataObject<G>> {
    const { root } = closure;
    if (root.descriptor !== this.source.link)
      throw new Error(`${root.link} is written to ${root.descriptor}, not to ${this.source.link}`);
    const image = this.#imageOf(closure);
    if (image.root.descriptor !== this.target.link)
      throw new Error(`the image of ${root.link} is written to ${image.root.descriptor}, not to ${this.target.link}`);
    return image;
  }

  followedBy<I extends ValueMap, H extends ValueMap>(this: Morphism<F, I>, next: Morphism<I, H>): Morphism<F, H> {
    if (next.source.link !== this.target.link)
      throw new Error(`a morphism from ${next.source.link} cannot follow one to ${this.target.link}`);
    return new Morphism(this.source, next.target, (closure) => next.mapClosure(this.mapClosure(closure)));
  }
}

export class Morphisms<G extends ValueMap> {
  readonly target: SchemaObject<G>;
  // why: a function rather than the morphism, since morphisms from schemas of different fields share no type;
  // `adding` has the fields, and reads the root with them.
  readonly #imagesBySource = new Map<Link<unknown>, (closure: Closure<TaggedObject>) => Closure<DataObject<G>>>();

  constructor(target: SchemaObject<G>) {
    this.target = target;
  }

  adding<F extends ValueMap>(morphism: Morphism<F, G>): Morphisms<G> {
    const { source } = morphism;
    if (morphism.target.link !== this.target.link)
      throw new Error(`the morphism from ${source.link} maps to ${morphism.target.link}, not to ${this.target.link}`);
    if (source.link === this.target.link)
      throw new Error(`${source.link} is the target, and the closure of its object is given as it is`);
    if (this.#imagesBySource.has(source.link)) throw new Error(`${source.link} is given two morphisms`);
    const added = new Morphisms(this.target);
    for (const [link, imageOf] of this.#imagesBySource) added.#imagesBySource.set(link, imageOf);
    added.#imagesBySource.set(source.link, (closure) =>
      morphism.mapClosure(new Closure(new DataObject(closure.root, source), closure.blobs.values())),
    );
    return added;
  }

  mapClosure(closure: Closure<TaggedObject>): Closure<DataObject<G>> {
    const { descriptor } = closure.root;
    if (descriptor === this.target.link)
      return new Closure(new DataObject(closure.root, this.target), closure.blobs.values());
    const imageOf = this.#imagesBySource.get(descriptor);
    if (imageOf === undefined) throw new Error(`${descriptor} is not a schema mapped here`);
    return imageOf(closure);
  }
}
