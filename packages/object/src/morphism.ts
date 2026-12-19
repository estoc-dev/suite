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
  // why: a function of any closure and not of the closures of `F`, so that the compiler takes a morphism of any
  // source for one from `ValueMap`, as `Morphisms` holds them.
  readonly #imageOf: (closure: Closure<TaggedObject>) => Closure<DataObject<G>>;

  constructor(
    source: SchemaObject<F>,
    target: SchemaObject<G>,
    imageOf: (closure: Closure<DataObject<F>>) => Closure<DataObject<NoInfer<G>>>,
  ) {
    this.source = source;
    this.target = target;
    this.#imageOf = (closure) => imageOf(new Closure(new DataObject(closure.root, source), closure.blobs.values()));
  }

  mapClosure(closure: Closure<TaggedObject>): Closure<DataObject<G>> {
    const image = this.#imageOf(closure);
    if (image.root.descriptor !== this.target.link)
      throw new Error(
        `the image of ${closure.root.link} is written to ${image.root.descriptor}, not to ${this.target.link}`,
      );
    return image;
  }

  followedBy<H extends ValueMap>(next: Morphism<G, H>): Morphism<F, H> {
    if (next.source.link !== this.target.link)
      throw new Error(`a morphism from ${next.source.link} cannot follow one to ${this.target.link}`);
    return new Morphism(this.source, next.target, (closure) => next.mapClosure(this.mapClosure(closure)));
  }
}

export class Morphisms<G extends ValueMap> {
  readonly target: SchemaObject<G>;
  readonly #morphisms: ReadonlyMap<Link<unknown>, Morphism<ValueMap, G>>;

  constructor(target: SchemaObject<G>, morphisms: Iterable<Morphism<ValueMap, G>>) {
    const bySource = new Map<Link<unknown>, Morphism<ValueMap, G>>();
    for (const morphism of morphisms) {
      const { source } = morphism;
      if (morphism.target.link !== target.link)
        throw new Error(`the morphism from ${source.link} maps to ${morphism.target.link}, not to ${target.link}`);
      if (source.link === target.link)
        throw new Error(`${target.link} is the target, and the closure of its object is given as it is`);
      if (bySource.has(source.link)) throw new Error(`${source.link} is given two morphisms`);
      bySource.set(source.link, morphism);
    }
    this.target = target;
    this.#morphisms = bySource;
  }

  morphismFrom(descriptor: Link<unknown>): Morphism<ValueMap, G> | undefined {
    return this.#morphisms.get(descriptor);
  }

  mapClosure(closure: Closure<TaggedObject>): Closure<DataObject<G>> {
    const { descriptor } = closure.root;
    if (descriptor === this.target.link)
      return new Closure(new DataObject(closure.root, this.target), closure.blobs.values());
    const morphism = this.morphismFrom(descriptor);
    if (morphism === undefined) throw new Error(`${descriptor} is not a schema mapped here`);
    return morphism.mapClosure(closure);
  }
}
