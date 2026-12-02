import { identityKit } from "@estoc/identity";
import { LinkValue } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { actionOver } from "@estoc/store";
import { GenerateKeyTask } from "./generate-key-task.ts";

const { secretKeys } = identityKit;

export const generateKey = actionOver(
  schema("Generate Key", { scheme: string() }),
  schema("Generated Key", { key: link() }),
  async ({ scheme: name }, tasks) => {
    const scheme = secretKeys.schemeNamed(name);
    if (scheme === undefined) throw new Error(`${name} is not the name of a scheme a curve signs in`);
    const key = await tasks.run(new GenerateKeyTask(secretKeys, scheme));
    return { key: new LinkValue(key.link) };
  },
);
