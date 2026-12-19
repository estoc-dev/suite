import { describe, expect, it } from "vitest";
import {
  type Blob,
  blobsOf,
  type DataObject,
  encodeObject,
  encodeSchema,
  type Implementation,
  Implementations,
  Model,
  type SchemaObject,
} from "../src/index.ts";

type PlainData = { readonly text: string };
type NoteData = { readonly body: string };

class Text extends Model {
  readonly text: string;

  constructor(object: DataObject, text: string) {
    super(object);
    this.text = text;
  }

  get blobs(): readonly Blob[] {
    return blobsOf(this.object);
  }
}

const plain: SchemaObject<PlainData> = encodeSchema({ title: "Plain", fields: { text: { type: "string" } } });
const note: SchemaObject<NoteData> = encodeSchema({ title: "Note", fields: { body: { type: "string" } } });

const plainText: Implementation<Text, PlainData> = {
  schema: plain,
  read: (object) => new Text(object, object.data.text),
};
const noteText: Implementation<Text, NoteData> = {
  schema: note,
  read: (object) => new Text(object, object.data.body),
};
const texts = new Implementations([plainText, noteText]);

const hello = encodeObject(plain, { text: "hello" });
const helloNote = encodeObject(note, { body: "hello" });
const reader = new Map([hello, helloNote].map((object) => [object.link, object]));

describe("a model", () => {
  it("has the link of the object it holds", () => {
    expect(new Text(hello, "hello").link).toBe(hello.link);
  });

  it("read from schemas of other fields holds the object of each, with its fields as written", async () => {
    const [fromPlain, fromNote] = await Promise.all([
      texts.read(hello.link, reader),
      texts.read(helloNote.link, reader),
    ]);
    expect(fromPlain.text).toBe(fromNote.text);
    expect(fromPlain.object.data).toEqual({ text: "hello" });
    expect(fromNote.object.data).toEqual({ body: "hello" });
    expect(fromPlain.link).not.toBe(fromNote.link);
  });
});
