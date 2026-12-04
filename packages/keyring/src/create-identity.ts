import { identityKit, type SignedIdentityData } from "@estoc/identity";
import { type EncodedObject, LinkValue } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { actionOver } from "@estoc/store";
import { CreateIdentityTask } from "./create-identity-task.ts";
import { curveSchemeNamed } from "./curve-scheme.ts";

export const createIdentity = actionOver(
  schema("Create Identity", { scheme: string() }),
  schema("Created Identity", { signedIdentity: link<EncodedObject<SignedIdentityData>>() }),
  async ({ scheme }, tasks) => {
    const signedIdentity = await tasks.run(new CreateIdentityTask(identityKit, curveSchemeNamed(scheme)));
    return { signedIdentity: new LinkValue(signedIdentity.link) };
  },
);
