import { SandboxFrame } from "@estoc/sandbox-frame";

/**
 * why: replacing what is drawn would take a frame out of its document with the elements around it, and
 * leave what was asked of the frame waiting on a document that is gone.
 */
export class DrawnFrames {
  readonly #script: string;
  readonly #takeDrag: () => void;
  #frames: SandboxFrame[] = [];

  constructor(script: string, takeDrag: () => void) {
    this.#script = script;
    this.#takeDrag = takeDrag;
  }

  open(parent: Element): SandboxFrame {
    const frame = new SandboxFrame(parent, this.#script, this.#takeDrag);
    this.#frames.push(frame);
    return frame;
  }

  removeAll(): void {
    for (const frame of this.#frames) frame.remove();
    this.#frames = [];
  }
}
