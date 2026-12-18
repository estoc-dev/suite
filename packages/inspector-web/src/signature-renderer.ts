import { identityKit, type SignatureData, signatureSchema } from "@estoc/identity";
import type { Renderer } from "@estoc/inspector";
import { type Child, h } from "./dom.ts";

// why: said beside the links, as they do not say by which identity versions the signature is honored.
const honoredBy =
  "Honored by the identity version it carries and those that version follows alone. The page looks at no others to verify it, a later one in the same file among them.";

export const signatureRenderer: Renderer<SignatureData, Child> = {
  schema: signatureSchema,
  async viewOf(signature, { reader, linkView, embed }) {
    const { signedIdentity, key, object } = await identityKit.signatures.verify(signature, reader);
    return [
      h(
        "dl",
        { class: "head" },
        h("dt", null, "Identifier"),
        h("dd", null, linkView(signedIdentity.identity.identifier)),
        h("dt", null, "Key"),
        h("dd", null, linkView(key.link)),
        h("dt", null, "Object"),
        h("dd", null, linkView(object)),
      ),
      h("p", { class: "note" }, honoredBy),
      embed(object),
    ];
  },
};
