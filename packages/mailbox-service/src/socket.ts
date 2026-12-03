/** must: an implementation gives the receiver each message whole, in the order the other end sent them. */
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
