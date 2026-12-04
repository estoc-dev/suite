export class ToldBlobCounts {
  readonly #waits = new Set<{
    readonly blobCount: number;
    resolve(blobCount: number): void;
    reject(error: Error): void;
  }>();
  #highestBlobCount = Number.NEGATIVE_INFINITY;
  #endError: Error | undefined;

  tell(blobCount: number): void {
    // why: the highest and not the last, since the count that is read as a page joins can be told after
    // that of a batch that was put since.
    this.#highestBlobCount = Math.max(this.#highestBlobCount, blobCount);
    for (const wait of this.#waits) {
      if (wait.blobCount >= this.#highestBlobCount) continue;
      this.#waits.delete(wait);
      wait.resolve(this.#highestBlobCount);
    }
  }

  end(error: Error): void {
    this.#endError = error;
    for (const { reject } of this.#waits) reject(error);
    this.#waits.clear();
  }

  async blobCountPast(blobCount: number): Promise<number> {
    if (this.#highestBlobCount > blobCount) return this.#highestBlobCount;
    if (this.#endError !== undefined) throw this.#endError;
    return new Promise((resolve, reject) => this.#waits.add({ blobCount, resolve, reject }));
  }
}
