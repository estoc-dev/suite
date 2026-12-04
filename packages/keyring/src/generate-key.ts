import { identityKit } from "@estoc/identity";
import { LinkValue } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { actionOver } from "@estoc/store";
import { curveSchemeNamed } from "./curve-scheme.ts";
import { GenerateKeyTask } from "./generate-key-task.ts";

export const generateKey = actionOver(
  schema("Generate Key", { scheme: string() }),
  schema("Generated Key", { key: link() }),
  async ({ scheme }, tasks) => {
    const key = await tasks.run(new GenerateKeyTask(identityKit.secretKeys, curveSchemeNamed(scheme)));
    return { key: new LinkValue(key.link) };
  },
);
