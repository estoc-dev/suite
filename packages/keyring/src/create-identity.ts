import { identityKit, type signedIdentitySchema } from "@estoc/identity";
import type { DataObject } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { actionOver, writtenObjectsOf } from "@estoc/task";
import { curveSchemeNamed } from "./curve-scheme.ts";

export const createIdentity = actionOver(
  schema("Create Identity", { scheme: string() }),
  schema("Created Identity", { signedIdentity: link<DataObject<typeof signedIdentitySchema>>() }),
  async ({ data: { scheme } }, _, clock) => {
    const at = clock();
    const root = identityKit.secretKeys.generate(curveSchemeNamed(scheme));
    const identity = identityKit.identities.encode(root.key, { at });
    const signedIdentity = await identityKit.signedIdentities.sign(identity, root.signer);
    return {
      result: { signedIdentity: signedIdentity.object },
      roots: [root.object, ...writtenObjectsOf([signedIdentity.object], at)],
    };
  },
);
