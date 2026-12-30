import { isLink, type Link, type SchemaObject } from "@estoc/object";

/**
 * why: a link from one page to another of the same list carries the name of the snapshot that the page it is on
 * was read of, so the two are pages of one list, whatever is written between reading them.
 */
interface PageOfSnapshot {
  readonly snapshot?: Link<unknown>;
}

export interface ListPlace extends PageOfSnapshot {
  readonly list: string;
  readonly from?: number;
}

export type LinkSet =
  | { readonly objectsOf: Link<SchemaObject> }
  | { readonly sourcesOf: Link<unknown> }
  | { readonly schemas: "all" };

export type LinksPlace = LinkSet & PageOfSnapshot & { readonly from?: number };

export interface BlobPlace {
  readonly blob: Link<unknown>;
}

export const actionsPlace = { actions: "all" } as const;

export const schemasPlace = { schemas: "all" } as const;

export interface FilledField {
  readonly name: string;
  readonly link: Link<unknown>;
}

/**
 * why: `filledField` sets that field of the form once for each entry of the browser history at the
 * place, not on each visit, so a visit back to an entry keeps what was typed in that field since.
 */
export interface ActionPlace {
  readonly action: Link<unknown>;
  readonly filledField?: FilledField;
}

/** must: tells the entry of the browser history at a place from every other entry. */
export type HistoryEntryID = string;

export type Place = ListPlace | LinksPlace | BlobPlace | typeof actionsPlace | ActionPlace;

export function fragmentOf(place: Place): string {
  if ("blob" in place) return `#${place.blob}`;
  if ("actions" in place) return "#actions";
  if ("action" in place) {
    const { action, filledField } = place;
    const fieldParameters = filledField === undefined ? {} : { field: filledField.name, link: filledField.link };
    return `#${new URLSearchParams({ action, ...fieldParameters })}`;
  }
  const start = [
    ...(place.from === undefined ? [] : [["from", String(place.from)]]),
    ...(place.snapshot === undefined ? [] : [["snapshot", place.snapshot]]),
  ];
  if ("schemas" in place) return ["#schemas", ...start.map((parameter) => new URLSearchParams([parameter]))].join("&");
  const [name, value] =
    "list" in place
      ? ["list", place.list]
      : "objectsOf" in place
        ? ["objects", place.objectsOf]
        : ["sources", place.sourcesOf];
  return `#${new URLSearchParams([[name, value], ...start])}`;
}

function numberIn(text: string | null): number | undefined {
  const number = text !== null && /^\d+$/.test(text) ? Number(text) : undefined;
  return Number.isSafeInteger(number) ? number : undefined;
}

export function placeIn(fragment: string): Place | undefined {
  const text = fragment.slice(1);
  if (isLink(text)) return { blob: text };
  if (text === "actions") return actionsPlace;
  const parameters = new URLSearchParams(text);
  const action = parameters.get("action");
  if (action !== null) {
    if (!isLink(action)) return undefined;
    const name = parameters.get("field");
    const link = parameters.get("link");
    return name !== null && link !== null && isLink(link) ? { action, filledField: { name, link } } : { action };
  }
  const from = numberIn(parameters.get("from"));
  const snapshot = parameters.get("snapshot");
  const start = { ...(from !== undefined && { from }), ...(snapshot !== null && isLink(snapshot) && { snapshot }) };
  const list = parameters.get("list");
  if (list !== null) return { list, ...start };
  if (parameters.get("schemas") === "") return { schemas: "all", ...start };
  const schema = parameters.get("objects");
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: a link does not tell what it links to, and the address names a schema there.
  if (schema !== null) return isLink(schema) ? { objectsOf: schema as Link<SchemaObject>, ...start } : undefined;
  const target = parameters.get("sources");
  return target !== null && isLink(target) ? { sourcesOf: target, ...start } : undefined;
}
