import type { RecordedDispatchData } from "@estoc/mailbox";
import type { Link } from "@estoc/object";

export interface UnsentDispatch {
  readonly dispatch: RecordedDispatchData["dispatch"];
  readonly undeliveredKind: string | undefined;
}

export type Sending = "pending" | "delivered" | UnsentDispatch;

/**
 * - why: by every Dispatch of the bundle, as a bundle that one Dispatch delivered is delivered whatever became of
 *   another.
 * - why: otherwise by the Dispatches that no other follows, as each one before was answered by the one that
 *   follows it. Of several that were given to `deliver`, the one of the least link is told, so that the same is
 *   told in whatever order the rows come.
 */
export function findSending(bundle: Link<unknown>, dispatches: readonly RecordedDispatchData[]): Sending | undefined {
  const dispatchesOfBundle = dispatches.filter((dispatch) => dispatch.bundle.link === bundle);
  if (dispatchesOfBundle.some(({ outbound }) => outbound !== undefined)) return "delivered";
  const followedLinks = new Set(dispatchesOfBundle.map(({ after }) => after?.link));
  const lastDispatches = dispatchesOfBundle.filter(({ dispatch }) => !followedLinks.has(dispatch.link));
  if (lastDispatches.some(({ request }) => request === undefined)) return "pending";
  const [told] = lastDispatches.toSorted((one, other) => (one.dispatch.link < other.dispatch.link ? -1 : 1));
  return told === undefined ? undefined : { dispatch: told.dispatch, undeliveredKind: told.undeliveredKind };
}
