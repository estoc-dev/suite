import type { ServingWorker } from "@estoc/channel";
import { clearOriginDirectory } from "@estoc/store/origin-directory";
import { type ReactNode, useState } from "react";
import type { AppFiles } from "./app-files.ts";

async function clearStore(worker: ServingWorker, { directory }: AppFiles): Promise<void> {
  // why: the worker is not asked to clear the files itself, as one that waits on a damaged store answers nothing.
  worker.terminate();
  await clearOriginDirectory(directory);
}

/**
 * - must: `files` are those that the entry of `worker` gives `serveInWorker`.
 * - must: render this in a root of its own, as React takes the whole of a root off the page where a view in it
 *   throws on what the store holds.
 */
export function ClearStoreButton({ worker, files }: { worker: ServingWorker; files: AppFiles }): ReactNode {
  const [isClearing, setIsClearing] = useState(false);
  const [failure, setFailure] = useState<{ readonly error: unknown }>();

  async function clearOnceConfirmed(): Promise<void> {
    if (!confirm("Delete all that this page keeps in this browser, with the keys in it? It cannot be brought back."))
      return;
    setIsClearing(true);
    setFailure(undefined);
    try {
      await clearStore(worker, files);
      location.reload();
    } catch (error) {
      setFailure({ error });
      setIsClearing(false);
    }
  }

  return (
    <>
      <button type="button" className="quiet" disabled={isClearing} onClick={() => void clearOnceConfirmed()}>
        Clear the store
      </button>
      {isClearing && (
        <p className="note" role="status">
          Clearing the store, once no other tab has it open.
        </p>
      )}
      {failure !== undefined && (
        <p className="problem" role="alert">
          {String(failure.error)}
        </p>
      )}
    </>
  );
}
