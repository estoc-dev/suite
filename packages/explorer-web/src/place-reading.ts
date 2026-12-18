import type { LinkPage, ListDescription } from "@estoc/app";
import { DataObject, type Link, type SchemaObject } from "@estoc/object";
import { type ActionForm, type ActionSource, entryOf, fieldsTaking, type TakingField } from "./action-page.ts";
import { type ActionSession, ActionSessions } from "./action-sessions.ts";
import { type BlobPage, readBlobPage } from "./blob-page.ts";
import { type LinkSetPage, type LinkSource, readLinkSetPage, shownLinkLimit } from "./link-page.ts";
import { type ListPage, readListPage, readRowSchema, type Source } from "./list-page.ts";
import type { LinksPlace, Place } from "./place.ts";
import { settled } from "./settled.ts";

export type PlaceSource = Source & ActionSource & LinkSource;

export interface BlobReading {
  readonly link: Link<unknown>;
  readonly page: BlobPage;
  readonly sources: Promise<PromiseSettledResult<LinkPage>>;
  readonly takingFields?: Promise<PromiseSettledResult<readonly TakingField[]>>;
}

export interface Candidates {
  readonly target: SchemaObject;
  readonly objects: Promise<PromiseSettledResult<LinkPage>>;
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

// why: what links to a blob and the actions that take it are read with the blob and shown apart from it, so a
// navigation does not wait for them, and a failure to read them leaves the blob on the page.
export async function readBlob(
  source: Pick<PlaceSource, "get" | "sourcesOf">,
  sessions: ActionSessions,
  link: Link<unknown>,
): Promise<BlobReading> {
  const sources = settled(source.sourcesOf(link, 0, shownLinkLimit));
  const page = await readBlobPage(source, link);
  const { inspection } = page;
  if (!(inspection instanceof DataObject)) return { link, page, sources };
  const forms = sessions.all().then((all) => all.map(({ form }) => form));
  const takingFields = settled(forms.then((all) => fieldsTaking(all, inspection.schema.link)));
  return { link, page, sources, takingFields };
}

function readAction(session: ActionSession): ActionReading {
  const candidatesByField = new Map(
    session.form.fields.flatMap(({ name, field, target }): [string, Candidates][] => {
      const entry = entryOf(field);
      if (target === undefined || entry === undefined || entry === "text") return [];
      return [[name, { target, objects: settled(session.readObjectsOf(target.link)) }]];
    }),
  );
  return { session, candidatesByField };
}

/** why: a runtime gives the same lists for as long as it runs, so the page reads them once. */
export class PlaceReader {
  readonly lists: Promise<PromiseSettledResult<readonly ListDescription[]>>;
  readonly #source: PlaceSource;
  readonly #sessions: ActionSessions;

  constructor(source: PlaceSource) {
    this.#source = source;
    this.#sessions = new ActionSessions(source);
    this.lists = settled(source.lists());
  }

  /** must: give a `historyEntry` that tells the entry of the browser history at `place` from every other entry. */
  read(place: Place | undefined, historyEntry: string): Promise<PromiseSettledResult<ShownPlace>> {
    return settled(this.#shownPlace(place, historyEntry));
  }

  async #shownPlace(place: Place | undefined, historyEntry: string): Promise<ShownPlace> {
    if (place === undefined || "list" in place) {
      const lists = await this.lists;
      if (lists.status === "rejected") throw lists.reason;
      const list = findShownList(lists.value, place);
      if (list === undefined) return { kind: "unlisted" };
      const rowSchema = await readRowSchema(this.#source, list.rows.link);
      return {
        kind: "list",
        list,
        page: await readListPage(this.#source, list, rowSchema, place?.from, place?.revision),
      };
    }
    if ("blob" in place) return { kind: "blob", blob: await readBlob(this.#source, this.#sessions, place.blob) };
    if ("actions" in place) return { kind: "actions", forms: (await this.#sessions.all()).map(({ form }) => form) };
    if ("action" in place) {
      const session = await this.#sessions.enter(place, historyEntry);
      return { kind: "action", action: session && readAction(session) };
    }
    return { kind: "links", place, page: await readLinkSetPage(this.#source, place, place.from, place.revision) };
  }
}
