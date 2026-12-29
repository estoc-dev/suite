import { type Channel, refuseCalls, type ServingWorker, serveWorkerChannels } from "@estoc/channel";
import type { Runtime } from "./runtime.ts";

const callsChannelName = "calls";

/** must: the entry of the worker calls `serveInWorker` as it starts. */
export function callsChannel(worker: ServingWorker): Channel {
  return worker.channelNamed(callsChannelName);
}

/**
 * must: call this as the worker starts and before it awaits anything, so the listener is in place for
 * a channel that a page opens as soon as the worker is made.
 */
export function serveRuntimeChannels(scope: Pick<EventTarget, "addEventListener">, runtime: Promise<Runtime>): void {
  const serve = runtime.then(
    (openRuntime) => (channel: Channel) => openRuntime.serve(channel),
    (error: unknown) => (channel: Channel) => refuseCalls(channel, error),
  );
  serveWorkerChannels(scope, [[callsChannelName, async (channel) => (await serve)(channel)]]);
}
