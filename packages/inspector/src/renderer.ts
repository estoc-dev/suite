import {
  type Blob,
  DataObject,
  type Implementation,
  Implementations,
  type Link,
  MisfitObject,
  type Reference,
  type SchemaObject,
} from "@estoc/object";
import type { ReactNode } from "react";
import { type BlobInspection, inspectBlob } from "./inspection.ts";

/** why: held as a result, so a failure to read what is embedded leaves the reading of the object that embeds it. */
export interface Embedding {
  readonly link: Link<unknown>;
  readonly rendering: PromiseSettledResult<Rendering>;
}

export type Embed = (reference: Reference<unknown>) => Promise<Embedding>;

export interface Renderer<T, S extends SchemaObject = SchemaObject> {
  readonly name: string;
  readonly schema: S;
  /**
   * - why: apart from `viewOf`, so that a page holds every blob that the view is of, those of what is embedded
   *   among them, before it draws any of it.
   * - must: verify here what the view shows as verified, as fitting `schema` says only that the shape of an object is
   *   right.
   */
  read(object: DataObject<S>, embed: Embed): Promise<T>;
  /**
   * why: a value that the page leaves to a frame is read as the frame shows it, after the view is committed, and
   * `isRead` tells of that. A value that the page reads itself has no reading left by then.
   */
  viewOf(value: T): { readonly view: ReactNode; readonly isRead?: Promise<void> };
}

export type Reading<T = unknown> =
  | { readonly kind: "read"; readonly id: number; readonly renderer: Renderer<T>; readonly value: T }
  | { readonly kind: "unread"; readonly renderer: Renderer<T>; readonly error: unknown };

export interface Rendering {
  readonly inspection: BlobInspection;
  readonly reading: Reading | undefined;
}

interface RendererImplementation extends Implementation<unknown> {
  readonly renderer: Renderer<unknown>;
  // why: declared with the object alone, as a renderer takes no scope and the page that asks has none to give.
  read(object: DataObject): Promise<unknown>;
}

export class Renderers {
  #readCount = 0;
  readonly #implementations: Implementations<unknown, RendererImplementation>;

  constructor(renderers: readonly Renderer<unknown>[]) {
    const embed: Embed = async (reference) => {
      const [rendering] = await Promise.allSettled([reference.read().then((blob) => this.readRendering(blob))]);
      return { link: reference.link, rendering };
    };
    this.#implementations = new Implementations(
      renderers.map((renderer) => ({
        renderer,
        schema: renderer.schema,
        read: (object: DataObject) => renderer.read(object, embed),
      })),
    );
  }

  async readRendering(blob: Blob): Promise<Rendering> {
    const inspection = await inspectBlob(blob);
    return { inspection, reading: await this.#readObject(inspection) };
  }

  async #readObject(inspection: BlobInspection): Promise<Reading | undefined> {
    if (!(inspection instanceof DataObject || inspection instanceof MisfitObject)) return undefined;
    const implementation = this.#implementations.implementationOf(inspection.schema.link);
    if (implementation === undefined) return undefined;
    const { renderer } = implementation;
    if (inspection instanceof MisfitObject)
      return { kind: "unread", renderer, error: new Error(`the data does not fit its schema: ${inspection.reason}`) };
    try {
      return { kind: "read", id: this.#readCount++, renderer, value: await implementation.read(inspection) };
    } catch (error) {
      return { kind: "unread", renderer, error };
    }
  }
}
