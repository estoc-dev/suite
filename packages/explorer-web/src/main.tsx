import { callsChannel } from "@estoc/app";
import { ClearStoreButton } from "@estoc/app/clear-store-button";
import { ServingWorker } from "@estoc/channel";
import { explorerFiles } from "@estoc/explorer/explorer-files";
import { createRoot } from "react-dom/client";
import { showExplorer } from "./page.ts";

// why: Vite resolves the name as it does that of an import, and bundles the worker it finds there.
const worker = new ServingWorker(new Worker(new URL("@estoc/explorer/worker", import.meta.url), { type: "module" }));
// why: the page does not wait for the worker to open the store, as what is sent before that waits in the port.
showExplorer(callsChannel(worker));
const footer = document.querySelector("footer");
if (footer === null) throw new Error("the page holds no footer");
createRoot(footer).render(<ClearStoreButton worker={worker} files={explorerFiles} />);
