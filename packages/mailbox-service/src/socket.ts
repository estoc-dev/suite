/** must: an implementation delivers each message whole at the other end, in the order sent. */
export interface Socket {
  send(message: Uint8Array<ArrayBuffer>): void;
  /**
   * - must: call this once; a socket has one receiver.
   * - must: an implementation calls `onClose` once, when either end closes, and `onMessage` no more after.
   */
  receive(onMessage: (message: Uint8Array) => void, onClose: () => void): void;
  /** must: `reason` is 123 bytes of UTF-8 at most, which is what a close frame holds. */
  close(code: number, reason: string): void;
}
