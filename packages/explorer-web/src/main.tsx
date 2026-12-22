import { callsChannel, clearStore } from "@estoc/app";
import { ServingWorker } from "@estoc/channel";
import { explorerFiles } from "@estoc/explorer/explorer-files";
import { createRoot } from "react-dom/client";
import { ClearStoreButton } from "./clear-store-button.tsx";
import { showExplorer } from "./page.ts";

// why: Vite resolves the name as it does that of an import, and bundles the worker it finds there.
const worker = new ServingWorker(new Worker(new URL("@estoc/explorer/worker", import.meta.url), { type: "module" }));
// why: the page does not wait for the worker to open the store, as what is sent before that waits in the port.
showExplorer(callsChannel(worker));
const footer = document.querySelector("footer");
if (footer === null) throw new Error("the page holds no footer");
// why: in a root of its own, as React takes the whole of a root off the page where a view in it throws on what the
// store holds.
createRoot(footer).render(<ClearStoreButton onClear={() => clearStore(worker, explorerFiles)} />);
