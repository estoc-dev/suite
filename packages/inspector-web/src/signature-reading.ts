import { identityKit, type Signature } from "@estoc/identity";
import { Implementations } from "@estoc/object";
import { type Child, h } from "./dom.ts";
import type { ReadingAs, ReadingViews } from "./reading.ts";

// why: said beside the links, as they do not say by which identity versions the signature is honored.
const honoredBy =
  "Honored by the identity version it carries and those that version follows alone. The page looks at no others to verify it, a later one in the same file among them.";

const signatures = new Implementations([identityKit.signatures.implementation]);

function signatureView({ signedIdentity, key, signedObject }: Signature, { linkView }: ReadingViews): Child {
  return [
    h(
      "dl",
      { class: "head" },
      h("dt", null, "Identifier"),
      h("dd", null, linkView(signedIdentity.identity.identifier)),
      h("dt", null, "Key"),
      h("dd", null, linkView(key.link)),
      h("dt", null, "Object"),
      h("dd", null, linkView(signedObject)),
    ),
    h("p", { class: "note" }, honoredBy),
  ];
}

export const signatureReading: ReadingAs<Signature> = {
  name: "a signature",
  implementations: signatures,
  read: ({ link }, reader) => signatures.read(link, reader),
  viewOf: (signature, views) => ({ view: signatureView(signature, views) }),
};
