import { identityKit } from "@estoc/identity";
import { link, schema, string } from "@estoc/schema";
import { actionOver } from "@estoc/task";
import { curveSchemeNamed } from "./curve-scheme.ts";

export const generateKey = actionOver(
  schema("Generate Key", { scheme: string() }),
  schema("Generated Key", { key: link() }),
  ({ data: { scheme } }) => {
    const { object, key } = identityKit.secretKeys.generate(curveSchemeNamed(scheme));
    return { result: { key: key.object }, roots: [object] };
  },
);
