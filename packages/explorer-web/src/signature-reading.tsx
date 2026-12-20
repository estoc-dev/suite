import { identityKit, type Signature } from "@estoc/identity";
import { Implementations } from "@estoc/object";
import type { ReadingAs } from "./reading.ts";
import { linkView } from "./value-view.tsx";

const honoredBy =
  "Honored by the identity version it carries and those that version follows alone. The page looks at no others to verify it, a later one that the store holds among them.";

const signatures = new Implementations([identityKit.signatures.implementation]);

export const signatureReading: ReadingAs<Signature> = {
  name: "a signature",
  implementations: signatures,
  read: ({ link }, reader) => signatures.read(link, reader),
  viewOf: ({ signedIdentity, key, signedObject }) => ({
    view: (
      <>
        <dl className="head">
          <dt>Identifier</dt>
          <dd>{linkView(signedIdentity.identity.identifier)}</dd>
          <dt>Key</dt>
          <dd>{linkView(key.link)}</dd>
          <dt>Object</dt>
          <dd>{linkView(signedObject)}</dd>
        </dl>
        <p className="note">{honoredBy}</p>
      </>
    ),
  }),
};
