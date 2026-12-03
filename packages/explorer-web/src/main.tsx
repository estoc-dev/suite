import { callsChannel } from "@estoc/app";
import { ServingWorker } from "@estoc/channel";
import { showExplorer } from "./page.tsx";

// why: Vite resolves the name as it does that of an import, and bundles the worker it finds there.
const worker = new ServingWorker(new Worker(new URL("@estoc/explorer/worker", import.meta.url), { type: "module" }));
// why: the page does not wait for the worker to open the store, as what is sent before that waits in the port.
showExplorer(callsChannel(worker));
