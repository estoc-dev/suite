import type { Bundle } from "@estoc/bundle";
import { identityKit } from "@estoc/identity";
import type { Scope } from "@estoc/object";
import type { UnixMilliseconds } from "@estoc/schema";
import { encodeInbound, type InboundObject } from "@estoc/task";

/**
 * must: people answer by the identity versions a reading holds, so commit the Inbound of one that comes from
 * elsewhere before the reading that asks the people for what goes by it, such as whether a signature that
 * carries it is honored.
 */
export async function encodeInboundIdentityVersion(
  bundle: Bundle,
  scope: Scope,
  at: UnixMilliseconds,
): Promise<InboundObject> {
  const inbound = await encodeInbound(bundle, scope, at);
  await identityKit.signedIdentities.read(await inbound.readLinkedObject(inbound.data.bundle.link));
  return inbound;
}
