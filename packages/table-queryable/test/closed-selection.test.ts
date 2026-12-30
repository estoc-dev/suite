import { type Blob, Closure, decodeBlob, encodeObject, type Link, type TaggedObject } from "@estoc/object";
import { heldObjects } from "@estoc/query";
import { link, schema } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { joined, runOn, type Sql, sql } from "@estoc/store/sqlite";
import { describe, expect, it } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import { ClosedSelection } from "../src/closed-selection.ts";
import { columnOf } from "../src/columns.ts";
import { StoreRevisions } from "../src/store-revisions.ts";

const pointer = schema("Pointer", { to: link() });
const pointerTo = (to: Blob) => encodeObject(pointer, { to });

type LinkOfObject = readonly [object: Link<unknown>, link: Link<unknown>];

const linksOf = (object: TaggedObject): LinkOfObject[] => object.links.map((each) => [object.link, each]);

const closureOf = async (object: TaggedObject): Promise<LinkOfObject[]> =>
  [...(await Closure.readFrom(object)).blobs.keys()].map((each) => [object.link, each]);

const valuesOf = (rows: readonly Sql[]) => sql`(VALUES ${joined(rows, ", ")})`;

describe("a closed selection of objects of no one schema", () => {
  const first = pointerTo(decodeBlob(Uint8Array.of(1)));
  const members = [pointer, first];
  const objectsHeldSince = [pointerTo(first)];

  const linksOfHeld = [...members, ...objectsHeldSince].flatMap(linksOf);
  const sqlLinksOfHeld = sql`(
    SELECT column1 AS object, column2 AS link
    FROM ${valuesOf(linksOfHeld.map(([object, each]) => sql`(${object}, ${each})`))})`;
  const sqlMembers = sql`
    SELECT column1 AS ${columnOf()} FROM ${valuesOf(members.map((member) => sql`(${member.link})`))}`;

  const readOfHeld = async (sqlReading: (closedSelection: ClosedSelection) => Sql) => {
    const backend = new BlobsBackend(memoryDatabase());
    const store = new Store(backend);
    await store.commit({ roots: [first], at: 0 });
    const input = new StoreRevisions(store, { after: 0, upTo: await backend.revision() });
    return runOn(store.connection, sqlReading(new ClosedSelection(heldObjects, input, sqlMembers, [])))
      .map((held) => [held.object, held.link])
      .toSorted();
  };

  it("gives the links of each member alone", async () => {
    expect(await readOfHeld((closedSelection) => closedSelection.sqlLinks(sqlLinksOfHeld))).toEqual(
      members.flatMap(linksOf).toSorted(),
    );
  });

  it("gives the closure of each member alone", async () => {
    const closures = await Promise.all(members.map(closureOf));
    expect(await readOfHeld((closedSelection) => closedSelection.sqlClosures(sqlLinksOfHeld))).toEqual(
      closures.flat().toSorted(),
    );
  });
});
