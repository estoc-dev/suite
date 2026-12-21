import { Reference } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { actionOver } from "@estoc/task";
import { curveSchemeNamed } from "./curve-scheme.ts";
import { GenerateKeyTask } from "./generate-key-task.ts";

export const generateKey = actionOver(
  schema("Generate Key", { scheme: string() }),
  schema("Generated Key", { key: link() }),
  async ({ scheme }, tasks) => {
    const key = await tasks.run(new GenerateKeyTask(curveSchemeNamed(scheme)));
    return { key: Reference.fromBlob(key.object) };
  },
);
