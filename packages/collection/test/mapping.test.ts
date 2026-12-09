import { encodeSchema, type Link, LinkValue, type Schema, type ValueMap } from "@estoc/object";
import { rowsOfSchema, TakenFields } from "@estoc/query";
import { integer, link, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import {
  type FunctionName,
  heldObjectSchema,
  type Mapping,
  mappingJoinedAt,
  mappingNamed,
  mappingOf,
  mappingOfEachInClosureAt,
  mappingOfEachLinkFrom,
  mappingOfObjects,
  mappingTaking,
} from "../src/mapping.ts";

const card = schema("Card", { title: string(), owner: link(), count: integer() });
const cardRow = schema("Card Row", { card: link(), title: string() });
const titled = schema("Titled", { title: string() });
const owned = schema("Owned", { owner: link() });

const fieldsTakenOf = <F extends ValueMap>(rowsRead: Schema, rowSchema: Schema<F>) =>
  new TakenFields(rowsOfSchema({ of: "blobs" }, rowsRead), rowSchema);
const titlesOf = <F extends ValueMap>(rowsRead: Schema, rowSchema: Schema<F>, field = "title") =>
  mappingTaking(mappingOf(rowsRead), fieldsTakenOf(rowsRead, rowSchema).takingField("title", field).rowsExpression());
const cardRowsOf = (rowsRead: Mapping<ValueMap>) =>
  mappingTaking(
    rowsRead,
    fieldsTakenOf(card, cardRow).takingLink("card").takingField("title", "title").rowsExpression(),
  );

const linkTo = ({ link }: { readonly link: Link<unknown> }) => new LinkValue(link);
const [noTitles, titles] = [crypto.randomUUID(), crypto.randomUUID()];

describe("the definition of a mapping", () => {
  it("holds, where rows are taken of others, their schema, a link to the definition of what gives the rows read and what each field takes", () => {
    expect(cardRowsOf(mappingOf(card)).definition.data).toEqual({
      rows: linkTo(cardRow),
      rowsRead: linkTo(mappingOf(card).definition),
      taken: { card: { take: "link" }, title: { take: "field", name: "title" } },
    });
  });

  it("holds, where each object gives a row with the schema it names, the schema of the rows", () => {
    expect(mappingOfObjects.definition.data).toEqual({ rows: linkTo(heldObjectSchema) });
  });

  it("holds, where the objects of a schema are the rows, the schema", () => {
    expect(mappingOf(titled).definition.data).toEqual({ rows: linkTo(titled) });
  });

  it("holds, where each link gives a row, the schema of the rows read and the field", () => {
    const definition = { rows: linkTo(owned), field: "owner" };
    expect(mappingOfEachLinkFrom(owned, "owner").definition.data).toEqual(definition);
    expect(mappingOfEachInClosureAt(owned, "owner").definition.data).toEqual(definition);
  });

  it("holds, where rows are joined, the schema of the rows read, the field and a link to the definition of what gives the others", () => {
    const titles = titlesOf(card, titled);
    const joinedRows = encodeSchema({ title: "", fields: { ...owned.document.fields, ...titled.document.fields } });
    expect(mappingJoinedAt(owned, "owner", titles, joinedRows).definition.data).toEqual({
      rows: linkTo(owned),
      field: "owner",
      linked: linkTo(titles.definition),
    });
  });

  it("holds, where a function gives the rows, its name and the schema of the rows", () => {
    expect(mappingNamed(noTitles, titled).definition.data).toEqual({ name: noTitles, rows: linkTo(titled) });
  });

  it("has the same link for mappings made apart of the same things", () => {
    const linksOfMappings = () => {
      const titles = titlesOf(card, titled);
      const joinedRows = encodeSchema({ title: "", fields: { ...owned.document.fields, ...titled.document.fields } });
      return [
        titles,
        cardRowsOf(mappingOf(card)),
        mappingOf(titled),
        mappingOfEachLinkFrom(owned, "owner"),
        mappingOfEachInClosureAt(owned, "owner"),
        mappingJoinedAt(owned, "owner", titles, joinedRows),
        mappingNamed(noTitles, titled),
      ].map(({ definition }) => definition.link);
    };
    const links = linksOfMappings();
    expect(linksOfMappings()).toEqual(links);
    expect(new Set(links).size).toBe(links.length);
  });

  it("has another link for other rows, other rows read, another field taken, another field or another name", () => {
    const retitled = schema("Retitled", { title: string() });
    const reowned = schema("Reowned", { owner: link(), keeper: link() });
    const named = schema("Named", { title: string(), name: string() });
    const differing: readonly (readonly [Mapping<ValueMap>, Mapping<ValueMap>])[] = [
      [titlesOf(card, titled), titlesOf(card, retitled)],
      [titlesOf(card, titled), titlesOf(titled, titled)],
      [titlesOf(named, titled), titlesOf(named, titled, "name")],
      [cardRowsOf(mappingOf(card)), cardRowsOf(mappingNamed(noTitles, card))],
      [mappingOf(titled), mappingOf(retitled)],
      [mappingOfEachLinkFrom(reowned, "owner"), mappingOfEachLinkFrom(reowned, "keeper")],
      [mappingOfEachLinkFrom(owned, "owner"), mappingOfEachLinkFrom(reowned, "owner")],
      [mappingNamed(noTitles, titled), mappingNamed(titles, titled)],
      [mappingNamed(noTitles, titled), mappingNamed(noTitles, retitled)],
    ];
    for (const [one, other] of differing) expect(one.definition.link).not.toBe(other.definition.link);
  });

  it("has, where rows are joined, another link for another mapping that gives the others", () => {
    const joinedRows = encodeSchema({ title: "", fields: { ...owned.document.fields, ...titled.document.fields } });
    const joinedTo = (name: FunctionName) => mappingJoinedAt(owned, "owner", mappingNamed(name, titled), joinedRows);
    expect(joinedTo(titles).definition.link).toBe(joinedTo(titles).definition.link);
    expect(joinedTo(titles).definition.link).not.toBe(joinedTo(noTitles).definition.link);
  });
});
