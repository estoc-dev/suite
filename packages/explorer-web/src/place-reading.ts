import type { LinkPage, ListDescription } from "@estoc/app";
import { AbsentBlob, type Blob, DataObject, type Link, type SchemaObject } from "@estoc/object";
import { type ActionForm, type ActionSource, entryOf, fieldsTaking, type TakingField } from "./action-page.ts";
import { type ActionSession, ActionSessions } from "./action-sessions.ts";
import { type BlobPage, readBlobPage } from "./blob-page.ts";
import { type LinkSetPage, type LinkSource, readLinkSetPage, shownLinkLimit } from "./link-page.ts";
import { type ListPage, readListPage, type Source } from "./list-page.ts";
import type { HistoryEntryID, LinksPlace, Place } from "./place.ts";
import { settleReading } from "./settle-reading.ts";

export type PlaceSource = Source & ActionSource & LinkSource;

export interface BlobReading {
  readonly link: Link<unknown>;
  readonly page: BlobPage;
  readonly sources: PromiseSettledResult<LinkPage>;
  readonly takingFields?: PromiseSettledResult<readonly TakingField[]>;
}

export interface Candidates {
  readonly target: SchemaObject;
  readonly objects: PromiseSettledResult<LinkPage>;
}

export interface ActionReading {
  readonly session: ActionSession;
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

// why: what links to a blob and the actions that take it are held as results, so a failure to read them leaves the
// blob on the page.
export async function readBlob(
  source: Pick<PlaceSource, "readBlob" | "sourcesOf">,
  sessions: ActionSessions,
  link: Link<unknown>,
): Promise<BlobReading> {
  const blob = await source.readBlob(link);
  const [page, sources] = await Promise.all([
    readBlobPage(blob),
    settleReading(source.sourcesOf(blob, 0, shownLinkLimit)),
  ]);
  const { inspection } = page;
  if (!(inspection instanceof DataObject)) return { link, page, sources };
  const forms = sessions.all().then((all) => all.map(({ form }) => form));
  const takingFields = await settleReading(forms.then((all) => fieldsTaking(all, inspection.schema.link)));
  return { link, page, sources, takingFields };
}

// why: the objects that fit a field are held as a result, so a failure to read them leaves the form on the page.
async function readAction(session: ActionSession): Promise<ActionReading> {
  const candidates = await Promise.all(
    session.form.fields.flatMap(({ name, field, target }) => {
      const entry = entryOf(field);
      if (target === undefined || entry === undefined || entry === "text") return [];
      return [
        settleReading(session.readObjectsOf(target)).then((objects): [string, Candidates] => [
          name,
          { target, objects },
        ]),
      ];
    }),
  );
  return { session, candidatesByField: new Map(candidates) };
}

async function readDescribedBlob(schemas: Promise<readonly SchemaObject[]>, link: Link<unknown>): Promise<Blob> {
  const blob = (await schemas).flatMap(({ blobs }) => blobs).find((described) => described.link === link);
  if (blob === undefined) throw new AbsentBlob(link);
  return blob;
}

/** why: a runtime gives the same lists for as long as it runs, so the page reads them once. */
export class PlaceReader {
  readonly lists: Promise<PromiseSettledResult<readonly ListDescription[]>>;
  readonly #source: PlaceSource;
  readonly #linkSource: LinkSource;
  readonly #sessions: ActionSessions;

  constructor(source: PlaceSource) {
    this.#source = source;
    this.#sessions = new ActionSessions(source);
    this.lists = settleReading(source.lists());
    this.#linkSource = {
      readBlob: (link) => this.#readBlob(link),
      objectsOf: (...span) => source.objectsOf(...span),
      sourcesOf: (...span) => source.sourcesOf(...span),
      schemas: (...span) => source.schemas(...span),
    };
  }

  /**
   * why: a place is read with all that it shows, as the browser applies the scroll of an entry of its history once
   * the place is shown, which takes the height of all of it.
   */
  read(place: Place | undefined, historyEntry: HistoryEntryID): Promise<PromiseSettledResult<ShownPlace>> {
    return settleReading(this.#shownPlace(place, historyEntry));
  }

  async #shownPlace(place: Place | undefined, historyEntry: HistoryEntryID): Promise<ShownPlace> {
    if (place === undefined || "list" in place) {
      const lists = await this.lists;
      if (lists.status === "rejected") throw lists.reason;
      const list = findShownList(lists.value, place);
      if (list === undefined) return { kind: "unlisted" };
      return { kind: "list", list, page: await readListPage(this.#source, list, place?.from, place?.revision) };
    }
    if ("blob" in place) return { kind: "blob", blob: await readBlob(this.#linkSource, this.#sessions, place.blob) };
    if ("actions" in place) return { kind: "actions", forms: (await this.#sessions.all()).map(({ form }) => form) };
    if ("action" in place) {
      const session = await this.#sessions.enter(place, historyEntry);
      return { kind: "action", action: session && (await readAction(session)) };
    }
    return { kind: "links", place, page: await readLinkSetPage(this.#linkSource, place, place.from, place.revision) };
  }

  /**
   * why: a runtime describes its lists and actions with schemas that its store need not hold, and the page links
   * to each of them by its link, so a blob is read of whichever of the store and those schemas holds it. A failure
   * to read one of them is told only where none of the others holds the blob.
   */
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
    const sessions = await this.#sessions.all();
    return sessions.flatMap(({ form: { request, result, fields } }) => [
      request,
      result,
      ...fields.flatMap(({ target }) => target ?? []),
    ]);
  }
}
