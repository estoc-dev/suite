import { type CurveScheme, identityKit, type SignedIdentityObject, SoftwareSigner } from "@estoc/identity";
import { type Link, linkOf } from "@estoc/object";
import { type Store, type Task, Tasks } from "@estoc/store";
import { type IdentityVersionRows, identityVersionOf, peopleSeenIn } from "../src/identity-versions.ts";
import type { People } from "../src/index.ts";

export const { keys, signatures, signedIdentities, publish } = identityKit;

export const signer = (scheme: CurveScheme, fill = 1) =>
  SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(fill));
export const key = (scheme: CurveScheme, fill = 1) => signer(scheme, fill).key;
export const byLink = (blobs: readonly Uint8Array[]) => new Map(blobs.map((bytes) => [linkOf(bytes), bytes]));

/** A task of `store` whose time is `at`, kept after its run: it reads what the store held when it was run. */
export const taskOf = (store: Store, at = 0): Promise<Task> => new Tasks(store, () => at).run(async (task) => task);

function rowsOf(...signedIdentities: readonly SignedIdentityObject[]): IdentityVersionRows {
  const signedIdentitiesByLink = new Map<Link<unknown>, SignedIdentityObject>();
  for (const signedIdentity of signedIdentities) {
    for (let each: SignedIdentityObject | undefined = signedIdentity; each !== undefined; each = each.identity.prior) {
      signedIdentitiesByLink.set(each.link, each);
    }
  }
  const rows = [...signedIdentitiesByLink.values()].map(identityVersionOf);
  const versionLinkOf = ({ signedIdentity }: (typeof rows)[number]) => signedIdentity.link;
  rows.sort(
    (a, b) => a.at - b.at || (versionLinkOf(a) < versionLinkOf(b) ? -1 : versionLinkOf(a) > versionLinkOf(b) ? 1 : 0),
  );
  return {
    async *rowsOf(root) {
      yield* rows.filter(({ identifier }) => identifier.link === root).map((data) => ({ data }));
    },
  };
}

export const peopleHavingSeen = (...versions: readonly SignedIdentityObject[]): People =>
  peopleSeenIn(rowsOf(...versions), byLink(versions.flatMap(({ blobs }) => blobs)));
