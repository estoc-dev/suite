import {
  type Field,
  isValueList,
  isValueMap,
  itemsOf,
  MisfitObject,
  memberOf,
  type Problem,
  SchemaObject,
  type Value,
  type ValueMap,
} from "@estoc/object";
import { type CheckedObject, type ObjectInspection, schemaOf, UncheckedObject } from "./inspection.ts";
import { meaningOf } from "./meaning.ts";

export interface Slot {
  readonly value: Value | undefined;
  readonly meaning: string | undefined;
  readonly problems: readonly string[];
  readonly parts: readonly Part[];
}

export interface Part {
  readonly key: string;
  readonly slot: Slot;
}

export interface FieldRow {
  readonly name: string;
  readonly field: Field | undefined;
  readonly slot: Slot;
}

export interface FieldTable {
  readonly rows: readonly FieldRow[];
  readonly isTyped: boolean;
}

export function fieldTableOf(inspection: ObjectInspection): FieldTable | undefined {
  if (inspection instanceof UncheckedObject) return undefined;
  const data = dataOf(inspection);
  if (data === undefined) return undefined;
  const schema = schemaOf(inspection);
  const typedFields = schema instanceof SchemaObject ? schema.fields : undefined;
  const fields = typedFields ?? {};
  const problemsUnder = problemsByKey(inspection instanceof MisfitObject ? inspection.problems : []);
  const names = new Set([...Object.keys(data), ...Object.keys(fields), ...problemsUnder.keys()]);
  return {
    rows: Array.from(names, (name) => {
      const field = memberOf(fields, name);
      return { name, field, slot: slotOf(memberOf(data, name), field, problemsUnder.get(name)) };
    }),
    isTyped: typedFields !== undefined,
  };
}

function dataOf(inspection: CheckedObject): ValueMap | undefined {
  return inspection instanceof SchemaObject ? { title: inspection.title, fields: inspection.fields } : inspection.data;
}

function problemsByKey(problems: readonly Problem[]): ReadonlyMap<string, readonly Problem[]> {
  const problemsUnder = new Map<string, Problem[]>();
  for (const { path, message } of problems) {
    const [key, ...rest] = path;
    if (key === undefined) continue;
    const problem = { path: rest, message };
    const found = problemsUnder.get(key);
    if (found === undefined) problemsUnder.set(key, [problem]);
    else found.push(problem);
  }
  return problemsUnder;
}

function slotOf(value: Value | undefined, type: Field | undefined, problems: readonly Problem[] = []): Slot {
  const itemType = type !== undefined && Array.isArray(value) ? itemsOf(type) : undefined;
  const problemsUnder = problemsByKey(problems);
  return {
    value,
    meaning: meaningOf(value, type),
    problems: problems.filter(({ path }) => path.length === 0).map(({ message }) => message),
    parts: partsOf(value).map(([key, part]) => ({ key, slot: slotOf(part, itemType, problemsUnder.get(key)) })),
  };
}

function partsOf(value: Value | undefined): (readonly [string, Value])[] {
  if (value === undefined) return [];
  if (isValueList(value)) return value.map((item, index) => [String(index), item]);
  return isValueMap(value) ? Object.entries(value) : [];
}
