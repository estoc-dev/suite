// @vitest-environment happy-dom
import { ed25519, eip191, loadIdentity, type Signature, SoftwareSigner, solanaOffchain } from "@estoc/identity";
import { inspectLink } from "@estoc/inspector";
import { Blob, DataObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import { assert, describe, expect, it, vi } from "vitest";
import { fragmentOf } from "../src/address.ts";
import { h } from "../src/dom.ts";
import { bundleLinkView } from "../src/link-view.ts";
import { renderers } from "../src/renderers.ts";
import { fileContextOf, renderingView } from "../src/rendering-view.ts";

const schemes = [ed25519, eip191, solanaOffchain];
const { keys, publish, signatures } = loadIdentity(schemes);
const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
const agent = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(2));
const signedIdentity = await publish(root, { agents: [agent.key], at: 1763078400000 });
const photo = new Blob(Uint8Array.of(0, 10, 255));
const signature = await signatures.sign(photo, agent, signedIdentity);

function blobOf({ link, blobs }: Signature): Blob {
  const found = blobs.find((blob) => blob.link === link);
  if (found === undefined) throw new Error(`the blobs of ${link} do not hold it`);
  return found;
}

async function viewAt(link: Link<unknown>, ...blobs: readonly Blob[]): Promise<HTMLElement> {
  const file = new Map<Link<unknown>, Blob>(blobs.map((blob) => [blob.link, blob]));
  const inspection = await inspectLink(link, file, renderers.schemas);
  assert.instanceOf(inspection, DataObject);
  const view = h(
    "div",
    null,
    renderingView(
      inspection,
      fileContextOf(
        file,
        bundleLinkView(undefined, () => {}),
      ),
    ),
  );
  await vi.waitFor(() => expect(view.querySelector(".band")).not.toBeNull());
  return view;
}

const textsOf = (view: HTMLElement, selector: string) =>
  Array.from(view.querySelectorAll(selector), (node) => node.textContent);

const hrefsOf = (view: HTMLElement, selector: string) =>
  Array.from(view.querySelectorAll(selector), (node) => node.getAttribute("href"));

describe("the view of a signature", () => {
  it.each(schemes)(
    "names who signed, the key that signed and the object, each as a link to follow, where a $name key signed it",
    async (scheme) => {
      const root = SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(1));
      const agent = SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(2));
      const signedIdentity = await publish(root, { agents: [agent.key], at: 1763078400000 });
      const signature = await signatures.sign(photo, agent, signedIdentity);
      const view = await viewAt(signature.link, ...signature.blobs);
      expect(textsOf(view, ".band")[0]).toBe("Rendered by this page");
      expect(textsOf(view, "dt")).toEqual(["Identifier", "Key", "Object"]);
      expect(hrefsOf(view, "dd a")).toEqual(
        [keys.encode(root.key).link, keys.encode(agent.key).link, photo.link].map((link) => fragmentOf({ link })),
      );
    },
  );

  it("says which identity versions it is honored by", async () => {
    const view = await viewAt(signature.link, ...signature.blobs);
    expect(textsOf(view, ".rendering > .note")).toEqual([
      "Honored by the identity version it carries and those that version follows alone. The page looks at no others to verify it, a later one in the same file among them.",
    ]);
  });

  it("is of the signature where the file gives a later identity version that does not list its key", async () => {
    const later = await publish(root, { prior: signedIdentity, at: 1763164800000 });
    const view = await viewAt(signature.link, ...signature.blobs, ...later.blobs);
    expect(textsOf(view, ".band")[0]).toBe("Rendered by this page");
  });

  it("names, as a link to follow, the signed identity that the file gives no blob for", async () => {
    const view = await viewAt(signature.link, blobOf(signature));
    expect(textsOf(view, ".rendering > p")).toEqual([
      "Not rendered by this page",
      `No blob is given for ${signedIdentity.link}.`,
    ]);
    expect(hrefsOf(view, ".note a")).toEqual([fragmentOf({ link: signedIdentity.link })]);
    expect(view.querySelector(".problem")).toBeNull();
  });

  it("says that the signature does not verify, for one whose bytes are altered", async () => {
    const altered = encodeObject(signatures.schema, {
      signedIdentity: new LinkValue(signedIdentity.link),
      object: new LinkValue(signature.object),
      signature: signature.signature.map((byte, index) => (index === 1 ? byte ^ 1 : byte)),
    });
    const view = await viewAt(altered.link, altered, ...signedIdentity.blobs);
    expect(textsOf(view, ".rendering > p")).toEqual([
      "Not rendered by this page",
      `the signature does not verify for ${photo.link}`,
    ]);
    expect(view.querySelector("dl")).toBeNull();
  });
});
