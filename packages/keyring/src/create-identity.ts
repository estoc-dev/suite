import type { signedIdentitySchema } from "@estoc/identity";
import { type DataObject, Reference } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { actionOver } from "@estoc/task";
import { CreateIdentityTask } from "./create-identity-task.ts";
import { curveSchemeNamed } from "./curve-scheme.ts";

export const createIdentity = actionOver(
  schema("Create Identity", { scheme: string() }),
  schema("Created Identity", { signedIdentity: link<DataObject<typeof signedIdentitySchema>>() }),
  async ({ scheme }, tasks) => {
    const signedIdentity = await tasks.run(new CreateIdentityTask(curveSchemeNamed(scheme)));
    return { signedIdentity: Reference.fromBlob(signedIdentity.object) };
  },
);
