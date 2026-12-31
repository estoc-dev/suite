import type { RecordedDispatchData } from "@estoc/mailbox";
import type { Link } from "@estoc/object";

export type Sending = "pending" | "delivered" | { readonly undeliveredKind: string };

/**
 * why: by every Dispatch of the bundle and not by the latest alone, as a bundle that one Dispatch delivered is
 * delivered whatever became of another. Only where each was turned back does the latest say how.
 */
export function sendingOf(bundle: Link<unknown>, dispatches: readonly RecordedDispatchData[]): Sending | undefined {
  const dispatchesOfBundle = dispatches.filter((dispatch) => dispatch.bundle.link === bundle);
  if (dispatchesOfBundle.some(({ outbound }) => outbound !== undefined)) return "delivered";
  if (dispatchesOfBundle.some(({ undeliveredKind }) => undeliveredKind === undefined)) return "pending";
  const undeliveredKind = dispatchesOfBundle.toSorted((one, other) => one.at - other.at).at(-1)?.undeliveredKind;
  return undeliveredKind === undefined ? undefined : { undeliveredKind };
}
