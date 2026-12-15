export class GrowthWaits {
  readonly #waits = new Set<{
    readonly revision: number;
    resolve(revision: number): void;
    reject(error: Error): void;
  }>();
  #latestRevision = Number.NEGATIVE_INFINITY;
  #endError: Error | undefined;

  tell(revision: number): void {
    // why: the highest and not the last told, since the revision that is read as a page joins can be told after
    // that of a batch that was put since.
    this.#latestRevision = Math.max(this.#latestRevision, revision);
    for (const wait of this.#waits) {
      if (wait.revision >= this.#latestRevision) continue;
      this.#waits.delete(wait);
      wait.resolve(this.#latestRevision);
    }
  }

  end(error: Error): void {
    this.#endError = error;
    for (const { reject } of this.#waits) reject(error);
    this.#waits.clear();
  }

  async revisionPast(revision: number): Promise<number> {
    if (this.#latestRevision > revision) return this.#latestRevision;
    if (this.#endError !== undefined) throw this.#endError;
    return new Promise((resolve, reject) => this.#waits.add({ revision, resolve, reject }));
  }
}
