import { SandboxFrame } from "@estoc/sandbox-frame";

/**
 * why: a frame leaves its document by `remove` and not along with the elements around it, so the frames of
 * what is drawn are held until the drawing that takes its place.
 */
export class DrawnFrames {
  readonly #script: string;
  #frames: SandboxFrame[] = [];

  constructor(script: string) {
    this.#script = script;
  }

  open(parent: Element): SandboxFrame {
    const frame = new SandboxFrame(parent, this.#script);
    this.#frames.push(frame);
    return frame;
  }

  removeAll(): void {
    for (const frame of this.#frames) frame.remove();
    this.#frames = [];
  }
}
