import type { Client, ListDescription, PagedSnapshot } from "@estoc/app";
import { type Rendering, readRendering } from "@estoc/inspector";
import { AbsentBlob, type Blob, DataObject, type Link, type SchemaObject, schemaRoot } from "@estoc/object";
import { type ActionForm, ActionForms, entryOf, fieldsTaking, type TakingField } from "./action-page.ts";
import { type LinkSetPage, type LinksAtRevision, readLinkSetPage, shownLinkLimit } from "./link-page.ts";
import { type ListPage, readListPage } from "./list-page.ts";
import type { LinksPlace, Place } from "./place.ts";
import { settleReading } from "./settle-reading.ts";

export type PlaceSource = Pick<Client, "actions" | "get" | "lists" | "readBlob" | "snapshot" | "snapshotAt">;

export interface BlobReading {
  readonly link: Link<unknown>;
  readonly rendering: Rendering;
  readonly sources: PromiseSettledResult<LinksAtRevision>;
  readonly takingFields?: PromiseSettledResult<readonly TakingField[]>;
}

export interface Candidates {
  readonly target: SchemaObject;
  readonly objects: PromiseSettledResult<LinksAtRevision>;
}

export interface ActionReading {
  readonly form: ActionForm;
  readonly candidatesByField: ReadonlyMap<string, Candidates>;
}

export type ShownPlace =
  | { readonly kind: "list"; readonly list: ListDescription; readonly page: ListPage }
  | { readonly kind: "unlisted" }
  | { readonly kind: "links"; readonly place: LinksPlace; readonly page: LinkSetPage }
  | { readonly kind: "blob"; readonly blob: BlobReading }
  | { readonly kind: "actions"; readonly forms: readonly ActionForm[] }
  | { readonly kind: "action"; readonly action: ActionReading | undefined };

export function findShownList(
  lists: readonly ListDescription[],
  place: Place | undefined,
): ListDescription | undefined {
  if (place === undefined) return lists[0];
  return "list" in place ? lists.find(({ name }) => name === place.list) : undefined;
}

async function readObjectsOf(schema: SchemaObject, source: Pick<PlaceSource, "snapshot">): Promise<LinksAtRevision> {
  const snapshot = await source.snapshot();
  return { ...(await snapshot.objectsOf(schema, 0, shownLinkLimit)), revision: snapshot.revision };
}

async function readSourcesOf(blob: Blob, source: Pick<PlaceSource, "snapshot">): Promise<LinksAtRevision> {
  const snapshot = await source.snapshot();
  return { ...(await snapshot.sourcesOf(blob, 0, shownLinkLimit)), revision: snapshot.revision };
}

// why: what links to a blob and the actions that take it are held as results, so a failure to read them leaves the
// blob on the page.
export async function readBlob(
  source: Pick<PlaceSource, "get" | "readBlob" | "snapshot">,
  forms: ActionForms,
  link: Link<unknown>,
): Promise<BlobReading> {
  const blob = await source.readBlob(link);
  const [rendering, sources] = await Promise.all([
    readRendering(blob, source),
    settleReading(readSourcesOf(blob, source)),
  ]);
  const { inspection } = rendering;
  if (!(inspection instanceof DataObject)) return { link, rendering, sources };
  const takingFields = await settleReading(forms.all().then((all) => fieldsTaking(all, inspection.schema.link)));
  return { link, rendering, sources, takingFields };
}

// why: the objects that fit a field are held as a result, so a failure to read them leaves the form on the page.
async function readAction(form: ActionForm, source: Pick<PlaceSource, "snapshot">): Promise<ActionReading> {
  const candidates = await Promise.all(
    form.fields.flatMap(({ name, field, target }) => {
      const entry = entryOf(field);
      if (target === undefined || entry === undefined || entry === "text") return [];
      return [
        settleReading(readObjectsOf(target, source)).then((objects): [string, Candidates] => [
          name,
          { target, objects },
        ]),
      ];
    }),
  );
  return { form, candidatesByField: new Map(candidates) };
}

async function readDescribedBlob(schemas: Promise<readonly SchemaObject[]>, link: Link<unknown>): Promise<Blob> {
  const blob = (await schemas).flatMap((schema) => [schema, schemaRoot]).find((candidate) => candidate.link === link);
  if (blob === undefined) throw new AbsentBlob(link);
  return blob;
}

/** why: a runtime gives the same lists for as long as it runs, so the page reads them once. */
export class PlaceReader {
  readonly lists: Promise<PromiseSettledResult<readonly ListDescription[]>>;
  readonly #source: PlaceSource;
  readonly #blobSource: Pick<PlaceSource, "get" | "readBlob" | "snapshot">;
  readonly #forms: ActionForms;

  constructor(source: PlaceSource) {
    this.#source = source;
    this.#forms = new ActionForms(source);
    this.lists = settleReading(source.lists());
    this.#blobSource = {
      get: (link) => source.get(link),
      readBlob: (link) => this.#readBlob(link),
      snapshot: () => source.snapshot(),
    };
  }

  /**
   * why: a place is read with all that it shows, as the browser applies the scroll of an entry of its history once
   * the place is shown, which takes the height of all of it.
   */
  read(place: Place | undefined): Promise<PromiseSettledResult<ShownPlace>> {
    return settleReading(this.#shownPlace(place));
  }

  async #shownPlace(place: Place | undefined): Promise<ShownPlace> {
    if (place === undefined || "list" in place) {
      const lists = await this.lists;
      if (lists.status === "rejected") throw lists.reason;
      const list = findShownList(lists.value, place);
      if (list === undefined) return { kind: "unlisted" };
      const snapshot = await this.#snapshotAt(place?.revision);
      return { kind: "list", list, page: await readListPage(snapshot, list, place?.from) };
    }
    if ("blob" in place) return { kind: "blob", blob: await readBlob(this.#blobSource, this.#forms, place.blob) };
    if ("actions" in place) return { kind: "actions", forms: await this.#forms.all() };
    if ("action" in place) {
      const form = (await this.#forms.all()).find(({ request }) => request.link === place.action);
      return { kind: "action", action: form && (await readAction(form, this.#source)) };
    }
    const snapshot = await this.#snapshotAt(place.revision);
    return { kind: "links", place, page: await readLinkSetPage(this.#blobSource, snapshot, place, place.from) };
  }

  async #snapshotAt(revision: number | undefined): Promise<PagedSnapshot> {
    return revision === undefined ? this.#source.snapshot() : this.#source.snapshotAt(revision);
  }

  // why: the page links to the schemas that a runtime describes its lists and actions with, which its store need not
  // hold.
  async #readBlob(link: Link<unknown>): Promise<Blob> {
    const readings = await Promise.allSettled([
      this.#source.readBlob(link),
      readDescribedBlob(this.#listSchemas(), link),
      readDescribedBlob(this.#actionSchemas(), link),
    ]);
    const reasons: unknown[] = [];
    for (const reading of readings) {
      if (reading.status === "fulfilled") return reading.value;
      reasons.push(reading.reason);
    }
    throw reasons.find((reason) => !(reason instanceof AbsentBlob)) ?? reasons[0];
  }

  async #listSchemas(): Promise<SchemaObject[]> {
    const lists = await this.lists;
    if (lists.status === "rejected") throw lists.reason;
    return lists.value.map(({ rowSchema }) => rowSchema);
  }

  async #actionSchemas(): Promise<SchemaObject[]> {
    const forms = await this.#forms.all();
    return forms.flatMap(({ request, result, fields }) => [
      request,
      result,
      ...fields.flatMap(({ target }) => target ?? []),
    ]);
  }
}
