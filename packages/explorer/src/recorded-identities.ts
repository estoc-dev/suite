import { identitySchema } from "@estoc/identity";
import { link, schema } from "@estoc/schema";
import { recordedWrittenObjects } from "@estoc/task";

const recordedIdentitySchema = schema("Recorded Identity", { identity: link(), key: link() });

/**
 * why: it goes by what the store records as written rather than by the identities it holds, since a store
 * also holds the Identity of everyone whose signature came in.
 */
export const recordedIdentities = recordedWrittenObjects
  .blobsLinkedAt("object")
  .rowsOf(identitySchema)
  .rowsTaking(recordedIdentitySchema, (taking) => [taking.link("identity"), taking.field("key", "key")]);
