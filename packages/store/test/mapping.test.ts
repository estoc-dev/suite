import { encodeSchema, type Link, LinkValue, type Schema, type ValueMap } from "@estoc/object";
import { integer, link, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { anyMemberObject, memberObjectOf } from "../src/index.ts";
import {
  type Mapping,
  mappingJoinedAt,
  mappingNamed,
  mappingOf,
  mappingOfEachInClosureAt,
  mappingOfEachLinkFrom,
  mappingTaking,
  mappingWhere,
} from "../src/mapping.ts";

const card = schema("Card", { title: string(), owner: link(), count: integer() });
const cardRow = schema("Card Row", { card: link(), title: string() });
const titled = schema("Titled", { title: string() });
const owned = schema("Owned", { owner: link() });

const memberCard = memberObjectOf(card);
const cardPaths = { card: memberCard.link, title: memberCard.field("title") };

const linkTo = ({ link }: { readonly link: Link<unknown> }) => new LinkValue(link);
const noRows = () => [];

describe("the definition of a mapping", () => {
  it("holds, where paths give the rows, the schema of the rows and what each path takes", () => {
    const memberSchema = linkTo(card);
    expect(mappingTaking(cardRow, cardPaths).definition.data).toEqual({
      rows: linkTo(cardRow),
      paths: { card: { take: "link", memberSchema }, title: { take: "field", name: "title", memberSchema } },
    });
  });

  it("holds no schema in a path that says none of the object read", () => {
    const written = schema("Written", { object: link(), schema: link<Schema>() });
    const schemasOfObjects = mappingTaking(written, { object: anyMemberObject.link, schema: anyMemberObject.schema });
    expect(schemasOfObjects.definition.data).toEqual({
      rows: linkTo(written),
      paths: { object: { take: "link" }, schema: { take: "schema" } },
    });
  });

  it("holds, where members are compared, the path and the value it is compared with", () => {
    const memberSchema = linkTo(card);
    expect(mappingWhere(memberCard.field("count"), 2).definition.data).toEqual({
      path: { take: "field", name: "count", memberSchema },
      value: 2,
    });
    expect(mappingWhere(anyMemberObject.schema, linkTo(card)).definition.data).toEqual({
      path: { take: "schema" },
      value: memberSchema,
    });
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
    const titles = mappingTaking(titled, { title: memberCard.field("title") });
    const joinedRows = encodeSchema({ title: "", fields: { ...owned.document.fields, ...titled.document.fields } });
    expect(mappingJoinedAt(owned, "owner", titles, joinedRows).definition.data).toEqual({
      rows: linkTo(owned),
      field: "owner",
      linked: linkTo(titles.definition),
    });
  });

  it("holds, where a function gives the rows, its name and the schema of the rows", () => {
    expect(mappingNamed("no titles", titled, noRows).definition.data).toEqual({
      name: "no titles",
      rows: linkTo(titled),
    });
  });

  it("has the same link for mappings made apart of the same things", () => {
    const linksOfMappings = () => {
      const titles = mappingTaking(titled, { title: memberObjectOf(card).field("title") });
      const joinedRows = encodeSchema({ title: "", fields: { ...owned.document.fields, ...titled.document.fields } });
      return [
        titles,
        mappingTaking(cardRow, { title: memberObjectOf(card).field("title"), card: memberObjectOf(card).link }),
        mappingWhere(memberObjectOf(card).field("count"), 2),
        mappingOf(titled),
        mappingOfEachLinkFrom(owned, "owner"),
        mappingOfEachInClosureAt(owned, "owner"),
        mappingJoinedAt(owned, "owner", titles, joinedRows),
        mappingNamed("no titles", titled, noRows),
      ].map(({ definition }) => definition.link);
    };
    const links = linksOfMappings();
    expect(linksOfMappings()).toEqual(links);
    expect(new Set(links).size).toBe(links.length);
  });

  it("has another link for other rows, another path, another value, another field or another name", () => {
    const retitled = schema("Retitled", { title: string() });
    const reowned = schema("Reowned", { owner: link(), keeper: link() });
    const title = memberCard.field("title");
    const count = memberCard.field("count");
    const differing: readonly (readonly [Mapping<ValueMap>, Mapping<ValueMap>])[] = [
      [mappingTaking(titled, { title }), mappingTaking(retitled, { title })],
      [mappingTaking(titled, { title }), mappingTaking(titled, { title: memberObjectOf(titled).field("title") })],
      [mappingWhere(count, 2), mappingWhere(count, 3)],
      [mappingWhere(title, "2"), mappingWhere(count, 2)],
      [mappingOf(titled), mappingOf(retitled)],
      [mappingOfEachLinkFrom(reowned, "owner"), mappingOfEachLinkFrom(reowned, "keeper")],
      [mappingOfEachLinkFrom(owned, "owner"), mappingOfEachLinkFrom(reowned, "owner")],
      [mappingNamed("no titles", titled, noRows), mappingNamed("titles", titled, noRows)],
      [mappingNamed("no titles", titled, noRows), mappingNamed("no titles", retitled, noRows)],
    ];
    for (const [one, other] of differing) expect(one.definition.link).not.toBe(other.definition.link);
  });

  it("has, where rows are joined, another link for another mapping that gives the others", () => {
    const joinedRows = encodeSchema({ title: "", fields: { ...owned.document.fields, ...titled.document.fields } });
    const joinedTo = (name: string) => mappingJoinedAt(owned, "owner", mappingNamed(name, titled, noRows), joinedRows);
    expect(joinedTo("titles").definition.link).toBe(joinedTo("titles").definition.link);
    expect(joinedTo("titles").definition.link).not.toBe(joinedTo("no titles").definition.link);
  });
});
