import type { ServingWorker } from "@estoc/channel";
import { clearOriginDirectory } from "@estoc/store/origin-directory";
import type { AppFiles } from "./app-files.ts";

/** must: `files` are those that the entry of `worker` gives `serveInWorker`. */
export async function clearStore(worker: ServingWorker, { directory }: AppFiles): Promise<void> {
  // why: the worker is not asked to clear the files itself, as one that waits on a damaged store answers nothing.
  worker.terminate();
  await clearOriginDirectory(directory);
}
