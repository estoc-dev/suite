import { identityVersionsOver } from "@estoc/people";
import { link, schema } from "@estoc/schema";
import { recordedWrittenObjects } from "@estoc/task";

const recordedIdentityVersionSchema = schema("Recorded identity version", {
  identifier: link(),
  signedIdentity: link(),
});

const recordedVersions = identityVersionsOver(recordedWrittenObjects.blobsLinkedAt("object"));

export const recordedIdentityVersions = recordedVersions.rowsTaking(recordedIdentityVersionSchema, (taking) => [
  taking.field("identifier", "identifier"),
  taking.field("signedIdentity", "signedIdentity"),
]);
