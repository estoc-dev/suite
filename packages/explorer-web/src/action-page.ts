import type { Client } from "@estoc/app";
import {
  type Blob,
  type DataObject,
  type DataWithTargetsOf,
  encodeObject,
  type Field,
  isLink,
  itemsOf,
  type Link,
  type SchemaObject,
  setOf,
  typeNameOf,
} from "@estoc/object";
import type { BlobSource } from "./blob-source.ts";

export type ActionSource = Pick<Client, "performEncoded"> & BlobSource;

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

export async function readActionForms(source: Pick<Client, "actions">): Promise<ActionForm[]> {
  return (await source.actions()).map(({ requestSchema, resultSchema, targets }) => ({
    request: requestSchema,
    result: resultSchema,
    fields: Object.entries(requestSchema.fields).map(([name, field]) => {
      const target = targets.find((each) => each.field === name);
      return target === undefined ? { name, field } : { name, field, target: target.schema };
    }),
  }));
}

/** why: a runtime lists the same actions for as long as it runs, so the page reads their forms once. */
export class ActionForms {
  readonly #source: Pick<Client, "actions">;
  #forms: Promise<readonly ActionForm[]> | undefined;

  constructor(source: Pick<Client, "actions">) {
    this.#source = source;
  }

  all(): Promise<readonly ActionForm[]> {
    this.#forms ??= readActionForms(this.#source).catch((error) => {
      this.#forms = undefined;
      throw error;
    });
    return this.#forms;
  }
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

type FieldValueWithTargets = DataWithTargetsOf<SchemaObject>[string];

async function readTarget(text: string, name: string, source: BlobSource): Promise<Blob> {
  if (!isLink(text)) throw new Error(`the field ${name} takes a link, which ${JSON.stringify(text)} is not`);
  return source.readBlob(text);
}

async function readValueIn(
  text: string,
  { name, field }: FormField,
  source: BlobSource,
): Promise<FieldValueWithTargets | undefined> {
  const entry = entryOf(field);
  const isLeftEmpty = entry === undefined || text.trim() === "";
  if (isLeftEmpty && field.optional === true) return undefined;
  if (entry === undefined) throw new Error(`the page has no input for the field ${name}, ${typeNameOf(field)}`);
  if (entry === "text") return text;
  if (entry === "link") return readTarget(text.trim(), name, source);
  const parts = isLeftEmpty ? [] : text.trim().split(/\s+/);
  const targets = await Promise.all(parts.map((part) => readTarget(part, name, source)));
  return field.type === "set" ? setOf(targets) : targets;
}

export async function readRequestOf(
  form: ActionForm,
  texts: ReadonlyMap<string, string>,
  source: BlobSource,
): Promise<DataObject> {
  const entries: [string, FieldValueWithTargets][] = [];
  for (const field of form.fields) {
    const value = await readValueIn(texts.get(field.name) ?? "", field, source);
    if (value !== undefined) entries.push([field.name, value]);
  }
  // why: assigning each member to an object would leave out a field named `__proto__`.
  return encodeObject(form.request, Object.fromEntries(entries));
}
