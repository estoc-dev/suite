import { type Link, LinkValue, type Schema, type ValueMap } from "@estoc/object";
import {
  entrySchema,
  heldBlobs,
  heldObjectSchema,
  linkSchema,
  rowsJoinedAt,
  rowsLinkedAt,
  rowsOfSchema,
  TakenFields,
} from "@estoc/query";
import { integer, link, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import type { RowsExpression } from "../src/expression.ts";
import {
  type EntryReach,
  type Mapping,
  mappingNamed,
  mappingOf,
  mappingOfEntries,
  mappingOfLinks,
  mappingOfObjects,
  mappingTaking,
} from "../src/mapping.ts";

const card = schema("Card", { title: string(), owner: link(), count: integer() });
const cardRow = schema("Card Row", { card: link(), title: string() });
const titled = schema("Titled", { title: string() });
const owned = schema("Owned", { owner: link() });

const heldRowsOf = (rowSchema: Schema): RowsExpression => rowsOfSchema(heldBlobs.expression, rowSchema);
const fieldsTakenOf = <F extends ValueMap>(rowsRead: RowsExpression, rowSchema: Schema<F>) =>
  new TakenFields(rowsRead, rowSchema, (field) => rowsLinkedAt(rowsRead, field));
const titlesOf = <F extends ValueMap>(rowsRead: Schema, rowSchema: Schema<F>, field = "title") =>
  mappingTaking(fieldsTakenOf(heldRowsOf(rowsRead), rowSchema).takingField("title", field).rowsExpression());
const cardRowsOf = (rowsRead: Schema) =>
  mappingTaking(
    fieldsTakenOf(heldRowsOf(rowsRead), cardRow).takingLink("card").takingField("title", "title").rowsExpression(),
  );
const titlesOfOwners = (linked: Schema) =>
  mappingTaking(
    fieldsTakenOf(rowsJoinedAt(heldRowsOf(owned), "owner", heldRowsOf(linked)), titled)
      .takingFieldAt("title", "right", "title")
      .rowsExpression(),
  );

const entriesOf = (rowsRead: Schema, field: string, reach: EntryReach) => mappingOfEntries(rowsRead, field, reach);

const linkTo = ({ link }: { readonly link: Link<unknown> }) => new LinkValue(link);
const [noTitles, titles] = [crypto.randomUUID(), crypto.randomUUID()];

describe("the definition of a mapping", () => {
  it("holds, where rows are taken of others, their schema, a link to the definition of what gives the rows read and what each field takes", () => {
    expect(cardRowsOf(card).definition.data).toEqual({
      rows: linkTo(cardRow),
      rowsRead: linkTo(mappingOf(card).definition),
      taken: { card: { take: "link" }, title: { take: "field", name: "title" } },
    });
  });

  it("holds, where each object gives a row with the schema it names, the schema of the rows", () => {
    expect(mappingOfObjects.definition.data).toEqual({ rows: linkTo(heldObjectSchema) });
  });

  it("holds, where each blob gives a row of Link, the schema of the rows", () => {
    expect(mappingOfLinks.definition.data).toEqual({ rows: linkTo(linkSchema) });
  });

  it("holds, where the objects of a schema are the rows, the schema", () => {
    expect(mappingOf(titled).definition.data).toEqual({ rows: linkTo(titled) });
  });

  it("holds, where rows give the entries of a join, the schema of the rows, the field and how far the entries reach", () => {
    expect(entriesOf(owned, "owner", "links").definition.data).toEqual({
      rows: linkTo(owned),
      field: "owner",
      reach: "links",
    });
  });

  it("holds, where a field is taken of what an entry links to, the link it is taken through and the schema of the rows linked to", () => {
    expect(titlesOfOwners(card).definition.data).toEqual({
      rows: linkTo(titled),
      rowsRead: linkTo(mappingOf(entrySchema).definition),
      taken: { title: { take: "fieldAt", link: "right", name: "title", rows: linkTo(card) } },
    });
  });

  it("holds, where a function gives the rows, its name and the schema of the rows", () => {
    expect(mappingNamed(noTitles, titled).definition.data).toEqual({ name: noTitles, rows: linkTo(titled) });
  });

  it("has the same link for mappings made apart of the same things", () => {
    const linksOfMappings = () => {
      return [
        titlesOf(card, titled),
        cardRowsOf(card),
        mappingOf(titled),
        mappingOfLinks,
        entriesOf(owned, "owner", "itself"),
        entriesOf(owned, "owner", "links"),
        entriesOf(owned, "owner", "closure"),
        titlesOfOwners(card),
        mappingNamed(noTitles, titled),
      ].map(({ definition }) => definition.link);
    };
    const links = linksOfMappings();
    expect(linksOfMappings()).toEqual(links);
    expect(new Set(links).size).toBe(links.length);
  });

  it("has another link for other rows, other rows read, another field taken, another field, another reach or another name", () => {
    const retitled = schema("Retitled", { title: string() });
    const reowned = schema("Reowned", { owner: link(), keeper: link() });
    const named = schema("Named", { title: string(), name: string() });
    const differing: readonly (readonly [Mapping<ValueMap>, Mapping<ValueMap>])[] = [
      [titlesOf(card, titled), titlesOf(card, retitled)],
      [titlesOf(card, titled), titlesOf(titled, titled)],
      [titlesOf(named, titled), titlesOf(named, titled, "name")],
      [cardRowsOf(card), cardRowsOf(named)],
      [titlesOfOwners(card), titlesOfOwners(named)],
      [mappingOf(titled), mappingOf(retitled)],
      [entriesOf(reowned, "owner", "links"), entriesOf(reowned, "keeper", "links")],
      [entriesOf(owned, "owner", "links"), entriesOf(reowned, "owner", "links")],
      [mappingNamed(noTitles, titled), mappingNamed(titles, titled)],
      [mappingNamed(noTitles, titled), mappingNamed(noTitles, retitled)],
    ];
    for (const [one, other] of differing) expect(one.definition.link).not.toBe(other.definition.link);
  });
});
