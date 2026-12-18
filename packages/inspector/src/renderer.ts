import { DataObject, type Link, type Reader, type SchemaObject, type ValueMap } from "@estoc/object";
import { type HeldSchemas, inspectLink, type LinkInspection } from "./inspection.ts";

export interface RenderContext<V> {
  readonly reader: Reader;
  linkView(link: Link<unknown>): V;
  embed(link: Link<unknown>): V;
}

/**
 * must: an object that fits the schema says only that its shape is right; what a view shows as verified,
 * its renderer verifies.
 */
export interface Renderer<F extends ValueMap, V> {
  readonly schema: SchemaObject<F>;
  viewOf(object: DataObject<F>, context: RenderContext<V>): V | Promise<V>;
}

export type Rendering<V> = { readonly schema: SchemaObject } & (
  | { readonly kind: "rendered"; readonly view: V }
  | { readonly kind: "unrendered"; readonly error: unknown }
);

export interface LinkRendering<V> {
  readonly inspection: LinkInspection;
  readonly rendering: Rendering<V> | undefined;
}

export class Renderers<V> {
  readonly schemas: HeldSchemas;
  readonly #renderers: ReadonlyMap<Link<unknown>, Renderer<ValueMap, V>>;

  constructor(renderers: Iterable<Renderer<ValueMap, V>>) {
    const byLink = new Map<Link<unknown>, Renderer<ValueMap, V>>();
    for (const renderer of renderers) {
      const { link } = renderer.schema;
      if (byLink.has(link)) throw new Error(`${link} is given two renderers`);
      byLink.set(link, renderer);
    }
    this.#renderers = byLink;
    this.schemas = new Map(Array.from(byLink, ([link, { schema }]) => [link, schema]));
  }

  /** why: that no renderer takes the schema of the object is told at once, and not once the object is read. */
  render(object: DataObject, context: RenderContext<V>): Promise<Rendering<V>> | undefined {
    const renderer = this.#renderers.get(object.schema.link);
    return renderer && renderingBy(renderer, object, context);
  }

  /**
   * why: an object the link leads to is checked by the schemas of the renderers, so one whose schema the
   * reader lacks is rendered too.
   */
  async renderLink(link: Link<unknown>, context: RenderContext<V>): Promise<LinkRendering<V>> {
    const inspection = await inspectLink(link, context.reader, this.schemas);
    return {
      inspection,
      rendering: inspection instanceof DataObject ? await this.render(inspection, context) : undefined,
    };
  }
}

async function renderingBy<V>(
  renderer: Renderer<ValueMap, V>,
  object: DataObject,
  context: RenderContext<V>,
): Promise<Rendering<V>> {
  const { schema } = renderer;
  try {
    return { schema, kind: "rendered", view: await renderer.viewOf(object, context) };
  } catch (error) {
    return { schema, kind: "unrendered", error };
  }
}
