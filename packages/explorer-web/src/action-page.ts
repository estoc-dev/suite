import type { Client } from "@estoc/app";
import {
  encodeObject,
  type Field,
  isLink,
  isValueMap,
  type Link,
  LinkValue,
  linkOf,
  memberOf,
  type Schema,
  setOf,
  type Value,
} from "@estoc/object";
import { type BlobPage, readBlobPage } from "./blob-page.ts";
import { readSchema } from "./schema.ts";
import { typeNameOf } from "./text.ts";

export type ActionSource = Pick<Client, "get" | "objectsOf" | "actions" | "performEncoded">;

export interface FormField {
  readonly name: string;
  readonly field: Field;
  readonly target?: Schema;
}

/** why: a form has no name, as an action has none but the title that its request schema gave itself. */
export interface ActionForm {
  readonly request: Schema;
  readonly result: Schema;
  readonly fields: readonly FormField[];
}

export async function readActionForms(source: ActionSource): Promise<ActionForm[]> {
  return Promise.all(
    (await source.actions()).map(async ({ data }) => {
      const request = await readSchema(source, data.request.link);
      const targetOf = (name: string) =>
        isValueMap(data.targetSchemas) ? memberOf(data.targetSchemas, name) : undefined;
      return {
        request,
        result: await readSchema(source, data.result.link),
        fields: await Promise.all(
          Object.entries(request.document.fields).map(async ([name, field]) => {
            const target = targetOf(name);
            return target instanceof LinkValue
              ? { name, field, target: await readSchema(source, target.link as Link<Schema>) }
              : { name, field };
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
  if ("items" in field && field.items.type === "link") return "links";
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

export function requestOf(form: ActionForm, texts: ReadonlyMap<string, string>): Uint8Array {
  // why: assigning each member to an object would leave out a field named `__proto__`.
  const data = Object.fromEntries(
    form.fields.flatMap((field): [string, Value][] => {
      const value = valueIn(texts.get(field.name) ?? "", field);
      return value === undefined ? [] : [[field.name, value]];
    }),
  );
  return encodeObject(form.request, data).bytes;
}

/**
 * why: the result and its schema are held here, as the form holds the result schema, so what the result
 * holds is shown from the bytes of the reply with no read of the source.
 */
export function readResultPage(
  source: Pick<ActionSource, "get">,
  form: ActionForm,
  result: Uint8Array,
): Promise<BlobPage> {
  const held = new Map<Link<unknown>, Uint8Array>(
    [result, ...form.result.blobs].map((bytes) => [linkOf(bytes), bytes]),
  );
  return readBlobPage({ get: async (link) => held.get(link) ?? source.get(link) }, linkOf(result));
}
