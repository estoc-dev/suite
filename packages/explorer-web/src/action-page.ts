import type { Client } from "@estoc/app";
import {
  type Blob,
  type DataObject,
  encodeObject,
  type Field,
  isLink,
  itemsOf,
  type Link,
  LinkValue,
  type SchemaObject,
  setOf,
  typeNameOf,
  type Value,
} from "@estoc/object";
import type { PageRendering } from "./renderer.ts";
import { renderers } from "./renderers.ts";
import { readSchemaObject } from "./schema.ts";

export type ActionSource = Pick<Client, "get" | "objectsOf" | "actions" | "performEncoded">;

export interface FormField {
  readonly name: string;
  readonly field: Field;
  readonly target?: SchemaObject;
}

/** why: a form has no name, as an action has none but the title that its request schema gave itself. */
export interface ActionForm {
  readonly request: SchemaObject;
  readonly result: SchemaObject;
  readonly fields: readonly FormField[];
}

export async function readActionForms(source: ActionSource): Promise<ActionForm[]> {
  return Promise.all(
    (await source.actions()).map(async (action) => {
      const request = await readSchemaObject(source, action.request.link);
      return {
        request,
        result: await readSchemaObject(source, action.result.link),
        fields: await Promise.all(
          Object.entries(request.fields).map(async ([name, field]) => {
            const target = action.targets.find((each) => each.field === name);
            return target === undefined
              ? { name, field }
              : { name, field, target: await readSchemaObject(source, target.schema.link) };
          }),
        ),
      };
    }),
  );
}

export interface TakingField {
  readonly form: ActionForm;
  readonly field: FormField;
}

export function fieldsTaking(forms: readonly ActionForm[], schema: Link<unknown>): TakingField[] {
  return forms.flatMap((form) =>
    form.fields.filter(({ target }) => target?.link === schema).map((field) => ({ form, field })),
  );
}

export type Entry = "text" | "link" | "links";

export function entryOf(field: Field): Entry | undefined {
  if (field.type === "string") return "text";
  if (field.type === "link") return "link";
  if (itemsOf(field)?.type === "link") return "links";
  return undefined;
}

function linkIn(text: string, name: string): LinkValue<unknown> {
  if (!isLink(text)) throw new Error(`the field ${name} takes a link, which ${JSON.stringify(text)} is not`);
  return new LinkValue(text);
}

function valueIn(text: string, { name, field }: FormField): Value | undefined {
  const entry = entryOf(field);
  const isLeftEmpty = entry === undefined || text.trim() === "";
  if (isLeftEmpty && field.optional === true) return undefined;
  if (entry === undefined) throw new Error(`the page has no input for the field ${name}, ${typeNameOf(field)}`);
  if (entry === "text") return text;
  if (entry === "link") return linkIn(text.trim(), name);
  const links = isLeftEmpty
    ? []
    : text
        .trim()
        .split(/\s+/)
        .map((part) => linkIn(part, name));
  return field.type === "set" ? setOf(links) : links;
}

export function requestOf(form: ActionForm, texts: ReadonlyMap<string, string>): DataObject {
  // why: assigning each member to an object would leave out a field named `__proto__`.
  const data = Object.fromEntries(
    form.fields.flatMap((field): [string, Value][] => {
      const value = valueIn(texts.get(field.name) ?? "", field);
      return value === undefined ? [] : [[field.name, value]];
    }),
  );
  return encodeObject(form.request, form.request.validate(data));
}

/**
 * why: the result and its schema are held here, as the form holds the result schema, so what the result
 * holds is shown from the blob of the reply with no read of the source.
 */
export function readResultPage(
  source: Pick<ActionSource, "get">,
  form: ActionForm,
  result: Blob,
): Promise<PageRendering> {
  const resultBlobs = new Map<Link<unknown>, Blob>([result, ...form.result.blobs].map((blob) => [blob.link, blob]));
  return renderers.read(result.link, { get: async (link) => resultBlobs.get(link) ?? source.get(link) });
}
