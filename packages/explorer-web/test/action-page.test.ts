import { BareLink, DataObject, encodeObject, PlainBlob, Reference } from "@estoc/object";
import { array, boolean, integer, link, optional, schema, set, string } from "@estoc/schema";
import { assert, describe, expect, it, vi } from "vitest";
import { ActionForms, fieldsTaking, readActionForms, readRequestOf } from "../src/action-page.ts";
import {
  entrySchema,
  type GivenAction,
  sourceHolding,
  sourceHoldingEntries,
  sourceOf,
  sourceWithActions,
} from "./fixtures.ts";

const greetingSchema = schema("Greeting", { text: string(), to: link() });

const greet: GivenAction = {
  requestSchema: schema("Greet", {
    words: string(),
    to: link(),
    note: optional(string()),
    others: array(link()),
  }),
  resultSchema: greetingSchema,
  targetSchemas: { to: entrySchema, others: entrySchema },
  perform: async ({ words, to }) => ({ result: { text: `${words}!`, ...(to !== undefined && { to }) }, commits: [] }),
};

const count: GivenAction = {
  requestSchema: schema("Count", { from: integer(), isLoud: optional(boolean()), all: array(link()) }),
  resultSchema: schema("Counted", {}),
  perform: async () => ({ result: {}, commits: [] }),
};

const entry = encodeObject(entrySchema, { name: "alone", count: 7 });
const otherBlob = new PlainBlob(Uint8Array.of(1));
const other = otherBlob.link;
const sourceOfLinked = sourceHoldingEntries(sourceHolding(sourceOf(), otherBlob), entry);

const formsOf = (...actions: readonly GivenAction[]) => readActionForms(sourceWithActions(sourceOf(), ...actions));

async function given(action: GivenAction) {
  const source = sourceWithActions(sourceOf(), action);
  const [form] = await readActionForms(source);
  if (form === undefined) throw new Error("the source lists no action");
  return { source, form };
}

const formOf = async (action: GivenAction) => (await given(action)).form;
const typed = (texts: Record<string, string>) => new Map(Object.entries(texts));

describe("the forms of the actions", () => {
  it("hold, for each action in the order of the runtime, the titles of its schemas and the fields of its request schema", async () => {
    expect(await formsOf(greet, count)).toMatchObject([
      {
        request: { link: greet.requestSchema.link, title: "Greet" },
        result: { link: greetingSchema.link, title: "Greeting" },
        fields: [
          { name: "to", field: { type: "link" }, target: { link: entrySchema.link, title: "Entry" } },
          { name: "note", field: { type: "string", optional: true } },
          { name: "words", field: { type: "string" } },
          {
            name: "others",
            field: { type: "array", items: { type: "link" } },
            target: { link: entrySchema.link, title: "Entry" },
          },
        ],
      },
      { request: { title: "Count" }, result: { title: "Counted" } },
    ]);
  });

  it("hold no target for a field that the action names no schema for", async () => {
    const { fields } = await formOf(count);
    expect(fields.map((field) => "target" in field)).toEqual([false, false, false]);
  });

  it("are read once, and are the same each time", async () => {
    const source = sourceWithActions(sourceOf(), greet, count);
    const actions = vi.spyOn(source, "actions");
    const forms = new ActionForms(source);
    expect(await forms.all()).toBe(await forms.all());
    expect(actions).toHaveBeenCalledTimes(1);
  });

  it("are read again after a read that failed, and once from then on", async () => {
    const source = sourceWithActions(sourceOf(), greet, count);
    const actions = vi.spyOn(source, "actions").mockRejectedValueOnce(new Error("database is locked"));
    const forms = new ActionForms(source);
    await expect(forms.all()).rejects.toThrow("database is locked");
    const read = await forms.all();
    expect(read.map(({ request }) => request.title)).toEqual(["Greet", "Count"]);
    expect(await forms.all()).toBe(read);
    expect(actions).toHaveBeenCalledTimes(2);
  });
});

describe("the fields that take objects written to a schema", () => {
  it("are those that the forms name that schema for, in the order of the forms", async () => {
    const farewell = {
      ...greet,
      requestSchema: schema("Farewell", { to: link() }),
      targetSchemas: { to: entrySchema },
    };
    const forms = await formsOf(count, greet, farewell);
    expect(fieldsTaking(forms, entrySchema.link).map(({ form, field }) => [form.request.title, field.name])).toEqual([
      ["Greet", "to"],
      ["Greet", "others"],
      ["Farewell", "to"],
    ]);
    expect(fieldsTaking(forms, greetingSchema.link)).toEqual([]);
  });
});

describe("the request of a form", () => {
  const dataOf = async (action: GivenAction, texts: Record<string, string>) => {
    const form = await formOf(action);
    return new DataObject(await readRequestOf(form, typed(texts), sourceOfLinked), form.request).data;
  };

  it("holds a string as it was typed, a link without the space around it, and each link of an array", async () => {
    expect(
      await dataOf(greet, { words: " good day ", to: ` ${entry.link}\n`, others: `${other}\n  ${entry.link} ` }),
    ).toEqual({
      words: " good day ",
      to: Reference.fromBlob(entry),
      others: [Reference.fromBlob(otherBlob), Reference.fromBlob(entry)],
    });
  });

  it("leaves out an optional field that nothing is typed for, and holds no link where none is", async () => {
    expect(await dataOf(greet, { words: "", to: entry.link, note: " ", others: "\n" })).toEqual({
      words: "",
      to: Reference.fromBlob(entry),
      others: [],
    });
  });

  it("holds the links of a set once each, in the order of a set", async () => {
    const gather = { ...greet, requestSchema: schema("Gather", { all: set(link()) }) };
    const [first, second] = [other, entry.link].sort();
    assert.exists(first);
    assert.exists(second);
    expect(await dataOf(gather, { all: `${second} ${first}\n${second}` })).toEqual({
      all: [new BareLink(first), new BareLink(second)],
    });
  });

  it("holds a field named __proto__ as any other", async () => {
    const remember = { ...count, requestSchema: schema("Remember", { ["__proto__"]: optional(string()) }) };
    const form = await formOf(remember);
    const request = await readRequestOf(form, new Map([["__proto__", "memo"]]), sourceOfLinked);
    const { data } = new DataObject(request, form.request);
    expect(Object.entries(data)).toEqual([["__proto__", "memo"]]);
  });

  it("is refused where a field of links holds what is not a link", async () => {
    await expect(dataOf(greet, { words: "hello" })).rejects.toThrow('the field to takes a link, which "" is not');
    await expect(dataOf(greet, { words: "hello", to: entry.link, others: `${other} nearby` })).rejects.toThrow(
      'the field others takes a link, which "nearby" is not',
    );
  });

  it("is refused where a field that is not optional is of a type the page has no input for", async () => {
    await expect(dataOf(count, { all: other })).rejects.toThrow("the page has no input for the field from, integer");
  });

  it("leaves out an optional field of a type the page has no input for, and holds no link for an empty array", async () => {
    const optionalCount: GivenAction = {
      ...count,
      requestSchema: schema("Count", { isLoud: optional(boolean()), all: array(link()) }),
    };
    expect(await dataOf(optionalCount, {})).toEqual({ all: [] });
  });
});
