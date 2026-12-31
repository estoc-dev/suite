import { identityKit, type identitySchema } from "@estoc/identity";
import type { DataObject } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { actionOver, writtenObjectsOf } from "@estoc/task";
import { curveSchemeNamed } from "./curve-scheme.ts";

/**
 * why: the Identity is recorded as written beside the Secret Key, as a store may record the Secret Key of a
 * key that is no identity of its own, and the Secret Key does not say which it is.
 */
export const createIdentity = actionOver(
  schema("Create Identity", { scheme: string() }),
  schema("Created Identity", { identity: link<DataObject<typeof identitySchema>>() }),
  ({ data: { scheme } }, _, clock) => {
    const secretKey = identityKit.secretKeys.generate(curveSchemeNamed(scheme));
    const identity = identityKit.identities.encode(secretKey.key);
    return {
      result: { identity: identity.object },
      roots: [secretKey.object, ...writtenObjectsOf([identity.object], clock())],
    };
  },
);
