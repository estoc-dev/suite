import { decodeBlob, encodeObject, PlainBlob, Reference } from "@estoc/object";
import { link, optional, schema, string } from "@estoc/schema";
import { assert, describe, expect, it, vi } from "vitest";
import { type ActionForm, readActionForms } from "../src/action-page.ts";
import { ActionSession, ActionSessions } from "../src/action-sessions.ts";
import { entrySchema, type GivenAction, sourceHoldingEntries, sourceOf, sourceWithActions } from "./fixtures.ts";

const greetingSchema = schema("Greeting", { text: string(), to: link() });

const greet: GivenAction = {
  requestSchema: schema("Greet", { words: string(), to: link(), note: optional(string()) }),
  resultSchema: greetingSchema,
  perform: async ({ words, to }) => ({ result: { text: `${words}!`, ...(to !== undefined && { to }) }, commits: [] }),
};

const tick: GivenAction = {
  requestSchema: schema("Tick", {}),
  resultSchema: schema("Ticked", {}),
  perform: async () => ({ result: {}, commits: [] }),
};

const entry = encodeObject(entrySchema, { name: "alone", count: 7 });
const other = new PlainBlob(Uint8Array.of(1)).link;

async function startSession(action: GivenAction): Promise<{ session: ActionSession; form: ActionForm }> {
  const source = sourceWithActions(sourceHoldingEntries(sourceOf(), entry), action);
  const [form] = await readActionForms(source);
  if (form === undefined) throw new Error("the source lists no action");
  return { session: new ActionSession(source), form };
}

describe("the sessions of the actions", () => {
  it("are one for each action, the same each time", () => {
    const sessions = new ActionSessions(sourceOf());
    const session = sessions.sessionOf(greet.requestSchema.link);
    expect(sessions.sessionOf(greet.requestSchema.link)).toBe(session);
    expect(sessions.sessionOf(tick.requestSchema.link)).not.toBe(session);
  });
});

describe("entering the place of an action", () => {
  const action = greet.requestSchema.link;
  const place = { action, filledField: { name: "to", link: entry.link } };

  it("keeps what was typed for that action where the place fills in no field", () => {
    const sessions = new ActionSessions(sourceOf());
    const session = sessions.sessionOf(action);
    session.setText("to", other);
    sessions.enter({ action }, "first");
    expect(session.textOf("to")).toBe(other);
  });

  it("sets the field that the place fills in to its link, over what was typed for it, and keeps the others", () => {
    const sessions = new ActionSessions(sourceOf());
    const session = sessions.sessionOf(action);
    session.setText("to", other);
    session.setText("words", "good day");
    sessions.enter(place, "first");
    expect(["words", "to"].map((field) => session.textOf(field))).toEqual(["good day", entry.link]);
    expect(sessions.sessionOf(tick.requestSchema.link).textOf("to")).toBe("");
  });

  it("sets the field once for an entry of the history, and again for another entry", () => {
    const sessions = new ActionSessions(sourceOf());
    const session = sessions.sessionOf(action);
    sessions.enter(place, "first");
    session.setText("to", "");
    sessions.enter(place, "first");
    expect(session.textOf("to")).toBe("");
    session.setText("to", other);
    sessions.enter(place, "first");
    expect(session.textOf("to")).toBe(other);
    sessions.enter(place, "second");
    expect(session.textOf("to")).toBe(entry.link);
  });
});

describe("the session of an action", () => {
  it("holds the text that was set for a field, and no text for the others", async () => {
    const { session } = await startSession(greet);
    session.setText("words", " good day ");
    expect(["words", "to"].map((field) => session.textOf(field))).toEqual([" good day ", ""]);
    expect(session.state).toBeUndefined();
  });

  it("has the runtime perform the action on the texts, and holds the bytes of the result and the commits", async () => {
    const commits = [entry.link, other];
    const { session, form } = await startSession({
      ...greet,
      perform: async (request) => ({ ...(await greet.perform(request)), commits }),
    });
    session.setText("words", "hello");
    session.setText("to", entry.link);
    await session.perform(form);
    const { bytes } = encodeObject(greetingSchema, { text: "hello!", to: Reference.fromBlob(entry) });
    expect(session.state).toMatchObject({ kind: "performed", result: decodeBlob(bytes), commits });
  });

  it("has the runtime perform the action on the texts set when it was asked to, and keeps those set since", async () => {
    const requests: unknown[] = [];
    const { session, form } = await startSession({
      ...greet,
      perform: async (request) => {
        requests.push(request);
        return greet.perform(request);
      },
    });
    session.setText("words", "hello");
    session.setText("to", entry.link);
    const completion = session.perform(form);
    session.setText("words", "goodbye");
    session.setText("note", "set since");
    await completion;
    expect(requests).toEqual([{ words: "hello", to: expect.objectContaining({ link: entry.link }) }]);
    expect(["words", "note"].map((field) => session.textOf(field))).toEqual(["goodbye", "set since"]);
  });

  it("reads the schema of its result and what the result links to through the object that the action returned", async () => {
    const { session, form } = await startSession(greet);
    session.setText("words", "hello");
    session.setText("to", entry.link);
    await session.perform(form);
    const { state } = session;
    assert(state?.kind === "performed");
    const result = encodeObject(greetingSchema, { text: "hello!", to: Reference.fromBlob(entry) });
    expect(await state.resultRendering).toMatchObject({
      status: "fulfilled",
      value: { inspection: { link: result.link, data: result.data, schema: { link: greetingSchema.link } } },
    });
    expect((await state.result.readLinkedBlob(entry.link)).link).toBe(entry.link);
  });

  it("holds why the runtime failed", async () => {
    const perform = async () => {
      throw new Error("the mailbox gave no answer");
    };
    const { session, form } = await startSession({ ...tick, perform });
    await session.perform(form);
    expect(session.state).toEqual({ kind: "failed", error: new Error("the mailbox gave no answer") });
  });

  it("holds why a request was refused, and asks nothing of the runtime", async () => {
    const perform = vi.fn(greet.perform);
    const { session, form } = await startSession({ ...greet, perform });
    session.setText("to", "somewhere");
    await session.perform(form);
    expect(session.state).toEqual({
      kind: "failed",
      error: new Error('the field to takes a link, which "somewhere" is not'),
    });
    expect(perform).not.toHaveBeenCalled();
  });
});
