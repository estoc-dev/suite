import { AbsentBlob, DataObject, type Link, type Reader, type SchemaObject, type TaggedObject } from "@estoc/object";
import {
  type CheckedObject,
  inspectedObjectOf,
  inspectLink,
  isObjectInspection,
  type LinkInspection,
  UncheckedObject,
} from "./inspection.ts";

export interface ValueView<View> {
  readonly view: View;
  /**
   * why: a value that the page leaves to a frame is read as the frame shows it, after the view is drawn. A
   * value that the page reads itself has no reading left by then.
   */
  readonly isRead?: Promise<void>;
}

export interface RenderingContext<Views, View> {
  readonly reader: Reader;
  embed(link: Link<unknown>): Promise<Rendering<Views, View>>;
}

/**
 * - why: `read` is apart from `viewOf`, so that a page reads all it shows, what is embedded among it, before it
 *   draws any of it.
 * - must: an object that fits `schema` says only that its shape is right; what a view shows as verified, `read`
 *   verifies.
 */
export interface Renderer<Views, View, T = unknown, S extends SchemaObject = SchemaObject> {
  readonly name: string;
  readonly schema: S;
  read(object: DataObject<S>, context: RenderingContext<Views, View>): Promise<T>;
  viewOf(value: T, views: Views): ValueView<View>;
}

export type Reading<Views, View, T = unknown> =
  | { readonly kind: "read"; readonly renderer: Renderer<Views, View, T>; readonly value: T }
  | { readonly kind: "unread"; readonly renderer: Renderer<Views, View, T>; readonly error: unknown };

export interface Rendering<Views, View> {
  readonly link: Link<unknown>;
  readonly inspection: LinkInspection;
  readonly isSchemaLent: boolean;
  readonly reading: Reading<Views, View> | undefined;
}

export class Renderers<Views, View> {
  readonly #renderers: ReadonlyMap<Link<unknown>, Renderer<Views, View>>;

  constructor(renderers: Iterable<Renderer<Views, View>>) {
    const byLink = new Map<Link<unknown>, Renderer<Views, View>>();
    for (const renderer of renderers) {
      const { link } = renderer.schema;
      if (byLink.has(link)) throw new Error(`${link} is given two renderers`);
      byLink.set(link, renderer);
    }
    this.#renderers = byLink;
  }

  async read(link: Link<unknown>, reader: Reader): Promise<Rendering<Views, View>> {
    const givenInspection = await inspectLink(link, reader);
    const lentInspection = this.#lentInspection(givenInspection);
    const inspection = lentInspection ?? givenInspection;
    return {
      link,
      inspection,
      isSchemaLent: lentInspection !== undefined,
      reading: isObjectInspection(inspection)
        ? await this.#readingOf(inspectedObjectOf(inspection), reader)
        : undefined,
    };
  }

  /**
   * why: a bundle can leave out the blob of a schema, and a link names one schema whoever gives it, so an object
   * whose schema the reader lacks is checked by the schema of a renderer.
   */
  #lentInspection(inspection: LinkInspection): CheckedObject | undefined {
    if (!(inspection instanceof UncheckedObject) || !(inspection.schema instanceof AbsentBlob)) return undefined;
    return this.#renderers.get(inspection.object.descriptor)?.schema.checkObject(inspection.object);
  }

  async #readingOf(object: TaggedObject, reader: Reader): Promise<Reading<Views, View> | undefined> {
    const renderer = this.#renderers.get(object.descriptor);
    if (renderer === undefined) return undefined;
    const context = { reader, embed: (link: Link<unknown>) => this.read(link, reader) };
    try {
      return { kind: "read", renderer, value: await renderer.read(new DataObject(object, renderer.schema), context) };
    } catch (error) {
      return { kind: "unread", renderer, error };
    }
  }
}
