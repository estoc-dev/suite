import { identityKit, type Signature } from "@estoc/identity";
import { Implementations } from "@estoc/object";
import { useInspectorPage } from "./inspector-page.ts";
import { LinkView } from "./link-view.tsx";
import type { ReadingAs } from "./reading.ts";

const signatures = new Implementations([identityKit.signatures.implementation]);

function SignatureView({ signature: { signedIdentity, key, signedObject } }: { signature: Signature }) {
  const { blobSourceName } = useInspectorPage();
  return (
    <>
      <dl className="head">
        <dt>Identifier</dt>
        <dd>
          <LinkView link={signedIdentity.identity.identifier} />
        </dd>
        <dt>Key</dt>
        <dd>
          <LinkView link={key.link} />
        </dd>
        <dt>Object</dt>
        <dd>
          <LinkView link={signedObject} />
        </dd>
      </dl>
      <p className="note">
        Honored by the identity version it carries and those that version follows alone. The page looks at no others to
        verify it, a later one in {blobSourceName} among them.
      </p>
    </>
  );
}

export const signatureReading: ReadingAs<Signature> = {
  name: "a signature",
  implementations: signatures,
  read: (object) => signatures.read(object),
  viewOf: (signature) => ({ view: <SignatureView signature={signature} /> }),
};
