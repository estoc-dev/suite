import type { JSX } from "@solidjs/web";

/**
 * why: a renderer makes its view once it has read, when no owner is current, so it gives what makes the
 * elements, which the page calls under an owner of its own.
 */
export type View = () => JSX.Element;
