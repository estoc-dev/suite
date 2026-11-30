import { isLink, type Link, type Schema } from "@estoc/object";

/**
 * How many blobs of the store a page is of: the first so many, in the order they were written. A
 * link from one page to another of the same list carries the count of the page it is on, so the
 * two are pages of one list, whatever is written between reading them. Left out, the page is of
 * all that the store holds when it is read.
 */
interface PageOfSnapshot {
  readonly blobCount?: number;
}

/**
 * `from` counts the rows of the list before where the page begins. The page goes on from there in
 * the order the list is shown: towards the end of a list shown in its own order, and towards the
 * front of one shown last row first. Left out, the page begins where the list as shown begins.
 */
export interface ListPlace extends PageOfSnapshot {
  readonly list: string;
  readonly from?: number;
}

/** The objects held that are written to a schema, or the objects held that link to a blob. */
export type LinkSet = { readonly objectsOf: Link<Schema> } | { readonly sourcesOf: Link<unknown> };

/** `from` counts the links of the set before where the page begins, and left out it is none. */
export type LinksPlace = LinkSet & PageOfSnapshot & { readonly from?: number };

export interface BlobPlace {
  readonly blob: Link<unknown>;
}

export const actionsPlace = { actions: "all" } as const;

export interface FilledField {
  readonly name: string;
  readonly link: Link<unknown>;
}

/**
 * A place with `filledField` has that field of the form set to the link, over what was typed for
 * it, once for each entry of the history of the browser that is at the place: a link to the place
 * makes an entry, and going back or forward to an entry makes none. So a form that was shown is as
 * it was left on going back to it. A page that is loaded again has set nothing yet.
 */
export interface ActionPlace {
  readonly action: Link<Schema>;
  readonly filledField?: FilledField;
}

export type Place = ListPlace | LinksPlace | BlobPlace | typeof actionsPlace | ActionPlace;

export function fragmentOf(place: Place): string {
  if ("blob" in place) return `#${place.blob}`;
  if ("actions" in place) return "#actions";
  if ("action" in place) {
    const { action, filledField } = place;
    const fieldParameters = filledField === undefined ? {} : { field: filledField.name, link: filledField.link };
    return `#${new URLSearchParams({ action, ...fieldParameters })}`;
  }
  const [name, value] =
    "list" in place
      ? ["list", place.list]
      : "objectsOf" in place
        ? ["objects", place.objectsOf]
        : ["sources", place.sourcesOf];
  const counts = [
    ["from", place.from],
    ["blobCount", place.blobCount],
  ] as const;
  return `#${new URLSearchParams([
    [name, value],
    ...counts.flatMap(([counted, count]) => (count === undefined ? [] : [[counted, String(count)]])),
  ])}`;
}

function countIn(text: string | null): number | undefined {
  const count = text !== null && /^\d+$/.test(text) ? Number(text) : undefined;
  return Number.isSafeInteger(count) ? count : undefined;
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
  const from = countIn(parameters.get("from"));
  const blobCount = countIn(parameters.get("blobCount"));
  const start = { ...(from !== undefined && { from }), ...(blobCount !== undefined && { blobCount }) };
  const list = parameters.get("list");
  if (list !== null) return { list, ...start };
  const schema = parameters.get("objects");
  if (schema !== null) return isLink(schema) ? { objectsOf: schema, ...start } : undefined;
  const target = parameters.get("sources");
  return target !== null && isLink(target) ? { sourcesOf: target, ...start } : undefined;
}
