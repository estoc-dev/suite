import { type EncodedObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import { type DataOf, link, schema, string } from "@estoc/schema";

export const successSchema = schema("Success", { input: link(), output: link() });

/**
 * must: `error` is the message of what was thrown, so where a runtime words an error itself, take
 * the same failure in another runtime as another row.
 */
export const failureSchema = schema("Failure", { input: link(), error: string() });

export type SuccessData = DataOf<typeof successSchema>;

export type FailureData = DataOf<typeof failureSchema>;

export function successOf(input: Link<unknown>, output: Link<unknown>): EncodedObject<SuccessData> {
  return encodeObject(successSchema, { input: new LinkValue(input), output: new LinkValue(output) });
}

// why: a string of an object holds no lone surrogate, and a message may.
const loneSurrogates = /\p{Surrogate}/gu;

export function errorOf(thrown: unknown): string {
  const message = thrown instanceof Error ? thrown.message : String(thrown);
  return message.replace(loneSurrogates, "\uFFFD");
}

export function failureOf(input: Link<unknown>, error: string): EncodedObject<FailureData> {
  return encodeObject(failureSchema, { input: new LinkValue(input), error });
}
