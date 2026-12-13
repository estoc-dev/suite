import { isLink, type Link, type SchemaObject } from "@estoc/object";

/**
 * why: a link from one page to another of the same list carries the `blobCount` of the page it is on,
 * so the two are pages of one list, whatever is written between reading them.
 */
interface PageOfSnapshot {
  readonly blobCount?: number;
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
 * place, not on each visit, so a form that was shown is as it was left on going back to it.
 */
export interface ActionPlace {
  readonly action: Link<SchemaObject>;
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
  const counts = (
    [
      ["from", place.from],
      ["blobCount", place.blobCount],
    ] as const
  ).flatMap(([counted, count]) => (count === undefined ? [] : [[counted, String(count)]]));
  if ("schemas" in place) return ["#schemas", ...counts.map((count) => new URLSearchParams([count]))].join("&");
  const [name, value] =
    "list" in place
      ? ["list", place.list]
      : "objectsOf" in place
        ? ["objects", place.objectsOf]
        : ["sources", place.sourcesOf];
  return `#${new URLSearchParams([[name, value], ...counts])}`;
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
  if (parameters.get("schemas") === "") return { schemas: "all", ...start };
  const schema = parameters.get("objects");
  if (schema !== null) return isLink(schema) ? { objectsOf: schema, ...start } : undefined;
  const target = parameters.get("sources");
  return target !== null && isLink(target) ? { sourcesOf: target, ...start } : undefined;
}
