import { base64urlnopad } from "@scure/base";

export const cardFragmentOf = (file: Uint8Array): string => `#${base64urlnopad.encode(file)}`;

export const cardFileIn = (fragment: string): Uint8Array => base64urlnopad.decode(fragment.replace(/^#/, ""));
