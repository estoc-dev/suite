import { type Field, type Item, isValueMap, type Value } from "@estoc/object";
import type { Inspection } from "./inspection.ts";
import { meaningOf } from "./meaning.ts";

export type InspectedObject = Extract<Inspection, { readonly kind: "object" }>;

/**
 * - `value` is none for a field that the data leaves out, and `parts` are the items of an array or
 *   the members of a map.
 * - `meaning` is what the format of its field, or of the items of its array, says the value is.
 */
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
  readonly unplacedProblems: readonly string[];
}

/**
 * A problem names its slot as text, and a name that holds `/` or `: ` can spell the slot of
 * another value as well as its own, so a problem that reads as that of more than one slot is held
 * at none of them.
 */
export function fieldTableOf({ data, schema }: InspectedObject): FieldTable {
  const fields = schema.kind === "schema" ? schema.document.fields : {};
  const problemsAt = new Map<string, string[][]>();
  const slotAt = (path: string, value: Value | undefined, type: Field | Item | undefined): Slot => {
    const problems: string[] = [];
    const problemLists = problemsAt.get(path);
    if (problemLists === undefined) problemsAt.set(path, [problems]);
    else problemLists.push(problems);
    const itemType = type?.type === "array" && Array.isArray(value) ? type.items : undefined;
    return {
      value,
      meaning: meaningOf(value, type),
      problems,
      parts: partsOf(value).map(([key, part]) => ({ key, slot: slotAt(`${path}/${key}`, part, itemType) })),
    };
  };
  const rowOf = (name: string, value: Value | undefined): FieldRow => {
    const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
    return { name, field, slot: slotAt(`#/${name}`, value, field) };
  };
  const rows = [
    ...Object.entries(data).map(([name, value]) => rowOf(name, value)),
    ...Object.keys(fields)
      .filter((name) => !Object.hasOwn(data, name))
      .map((name) => rowOf(name, undefined)),
  ];

  const unplacedProblems: string[] = [];
  for (const problem of schema.kind === "schema" ? schema.problems : []) {
    const [reading, ...others] = Array.from(readingsOf(problem)).flatMap(({ path, message }) =>
      (problemsAt.get(path) ?? []).map((problems) => ({ problems, message })),
    );
    if (reading !== undefined && others.length === 0) reading.problems.push(reading.message);
    else unplacedProblems.push(problem);
  }
  return { rows, unplacedProblems };
}

function* readingsOf(problem: string): Generator<{ readonly path: string; readonly message: string }> {
  for (let end = problem.indexOf(": "); end !== -1; end = problem.indexOf(": ", end + 1))
    yield { path: problem.slice(0, end), message: problem.slice(end + 2) };
}

function partsOf(value: Value | undefined): (readonly [string, Value])[] {
  if (value === undefined) return [];
  if (Array.isArray(value)) return (value as readonly Value[]).map((item, index) => [String(index), item]);
  return isValueMap(value) ? Object.entries(value) : [];
}
