import { type ReactNode, useState } from "react";

export function ClearStoreButton({ onClear }: { onClear: () => Promise<void> }): ReactNode {
  const [isClearing, setIsClearing] = useState(false);
  const [failure, setFailure] = useState<{ readonly error: unknown }>();

  async function clearOnceConfirmed(): Promise<void> {
    if (
      !confirm(
        "Delete your identity, its keys, your contacts and your messages from this browser? They cannot be brought back.",
      )
    )
      return;
    setIsClearing(true);
    setFailure(undefined);
    try {
      await onClear();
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
