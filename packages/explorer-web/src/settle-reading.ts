// why: a reading is started before the page that shows it is rendered, so why it failed is held as a value until then,
// where a promise that is rejected before anything reads it would be taken for one that nothing handles.
export function settleReading<T>(promise: Promise<T>): Promise<PromiseSettledResult<T>> {
  return promise.then(
    (value) => ({ status: "fulfilled", value }),
    (reason: unknown) => ({ status: "rejected", reason }),
  );
}
