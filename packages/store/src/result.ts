import { type EncodedObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import { type DataOf, link, schema, string } from "@estoc/schema";

/**
 * - A part reading one member of the collection it reads is a step. A step has a Success for each
 *   row it gave, which holds the member under `input` and the row under `output`, and none where
 *   it gave no row.
 * - A step that threw has one Failure and no Success, whatever it gave before it threw. `error` is
 *   the message of what was thrown, so where a runtime words an error itself, the same failure is
 *   another row in another runtime.
 */
export const successSchema = schema("Success", { input: link(), output: link() });

export const failureSchema = schema("Failure", { input: link(), error: string() });

export type SuccessData = DataOf<typeof successSchema>;

export type FailureData = DataOf<typeof failureSchema>;

export type StepResult = EncodedObject<SuccessData> | EncodedObject<FailureData>;

export function successOf(input: Link<unknown>, output: Link<unknown>): EncodedObject<SuccessData> {
  return encodeObject(successSchema, { input: new LinkValue(input), output: new LinkValue(output) });
}

export function failureOf(input: Link<unknown>, thrown: unknown): EncodedObject<FailureData> {
  return encodeObject(failureSchema, {
    input: new LinkValue(input),
    error: thrown instanceof Error ? thrown.message : String(thrown),
  });
}
