// @vitest-environment happy-dom
import { ed25519, loadIdentity, SoftwareSigner } from "@estoc/identity";
import { Blob } from "@estoc/object";
import { describe, expect, it } from "vitest";
import { fragmentOf } from "../src/address.ts";
import { h } from "../src/dom.ts";
import { DrawnFrames } from "../src/drawn-frames.ts";
import { bundleLinkView } from "../src/link-view.ts";
import { renderers } from "../src/renderers.ts";
import { signatureRenderer } from "../src/signature-renderer.ts";

const { keys, publish, signatures } = loadIdentity([ed25519]);
const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
const agent = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(2));
const signedIdentity = await publish(root, { agents: [agent.publicKey], at: 1763078400000 });
const photo = new Blob(Uint8Array.of(0, 10, 255));
const signature = await signatures.sign(photo, agent, signedIdentity);
const object = await renderers.read(photo.link, new Map([[photo.link, photo]]));

describe("the view of a signature", () => {
  const view = h(
    "div",
    null,
    signatureRenderer.viewOf(
      { signature, object },
      { linkView: bundleLinkView(undefined, () => {}), frames: new DrawnFrames("") },
    ).view,
  );

  it("names who signed, the key that signed and the object, each as a link to follow", () => {
    expect(Array.from(view.querySelectorAll("dt"), (node) => node.textContent)).toEqual([
      "Identifier",
      "Key",
      "Object",
    ]);
    expect(Array.from(view.querySelectorAll("dd a"), (node) => node.getAttribute("href"))).toEqual(
      [keys.encode(root.publicKey).link, keys.encode(agent.publicKey).link, photo.link].map((link) =>
        fragmentOf({ link }),
      ),
    );
  });

  it("says which identity versions it is honored by", () => {
    expect(view.querySelector(":scope > .note")?.textContent).toBe(
      "Honored by the identity version it carries and those that version follows alone. The page looks at no others to verify it, a later one in the same file among them.",
    );
  });

  it("shows below what the object it signs is read as", () => {
    expect(Array.from(view.querySelectorAll(".reading > p"), (node) => node.textContent)).toEqual([
      "Not read by this page",
      photo.link,
    ]);
  });
});
