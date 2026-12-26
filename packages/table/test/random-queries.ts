import { type Blob, decodeBlob, encodeObject, Reference, type SchemaObject, setOf } from "@estoc/object";
import {
  ascending,
  type Blobs,
  committedBlobs,
  committedRoots,
  descending,
  FunctionTable,
  heldBlobs,
  heldObjects,
  isRows,
  NamedFunction,
  RowType,
  roots,
} from "@estoc/query";
import { array, integer, link, optional, schema, set } from "@estoc/schema";
import type { SqliteStore } from "@estoc/store";
import { keccakprg } from "@noble/hashes/sha3-addons.js";

// biome-ignore lint/suspicious/noExplicitAny: a query made at random is of schemas chosen as it runs, so the types hold none of its fields.
type Any = any;

export interface Random {
  readonly seed: number;
  below(count: number): number;
  pick<T>(items: readonly T[]): T;
  chance(share: number): boolean;
}

class NoCandidate extends Error {}

/** why: the numbers are settled by the seed, so a query that fails is made again of its seed. */
export function randomOf(seed: number): Random {
  const generator = keccakprg();
  generator.addEntropy(new TextEncoder().encode(String(seed)));
  const next = (): number => generator.randomBytes(4).reduce((number, byte) => number * 256 + byte, 0) / 2 ** 32;
  const below = (count: number): number => Math.floor(next() * count);
  return {
    seed,
    below,
    pick<T>(items: readonly T[]): T {
      const item = items[below(items.length)];
      if (item === undefined) throw new NoCandidate();
      return item;
    },
    chance: (share) => next() < share,
  };
}

const photo = schema("Photo", { bytes: link() });
const card = schema("Card", { at: integer(), to: link(), rank: optional(integer()) });
const album = schema("Album", { cover: link(), items: array(link()), others: set(link()) });
const pointer = schema("Pointer", { to: link() });
const pair = schema("Pair", { one: link(), two: link() });
const place = schema("Place", { at: integer(), to: link() });
const maybe = schema("Maybe", { to: optional(link()), at: optional(integer()) });
const several = schema("Several", { to: link(), items: array(link()) });

const schemasTaken: readonly SchemaObject[] = [pointer, pair, place, maybe, several];
const schemasHeld: readonly SchemaObject[] = [photo, card, album, pointer, pair];

const placesOfObject = new NamedFunction(
  "11111111-2222-3333-4444-555555555555",
  "places",
  place,
  async function* (object) {
    for (const [at, linked] of [...new Set(object.links)].entries())
      yield { at, to: Reference.fromBlob(await object.readLinkedBlob(linked)) };
  },
);

export const functions = new FunctionTable([placesOfObject]);

const plainBlobOf = (text: string): Blob => decodeBlob(new TextEncoder().encode(text));

export async function commitRandomRoots(random: Random, store: SqliteStore): Promise<void> {
  const blobs: Blob[] = [plainBlobOf("a"), plainBlobOf("b")];
  const linked = () => Reference.fromBlob(random.pick(blobs));
  const commitCount = 1 + random.below(2);
  for (let commit = 0; commit < commitCount; commit += 1) {
    const rootCount = 2 + random.below(3);
    const committed = Array.from({ length: rootCount }, () => {
      const root = random.pick([
        () => encodeObject(photo, { bytes: linked() }),
        () =>
          encodeObject(card, {
            at: random.below(3),
            to: linked(),
            ...(random.chance(0.5) ? { rank: random.below(2) } : {}),
          }),
        () =>
          encodeObject(album, {
            cover: linked(),
            items: [linked(), linked()].slice(random.below(3)),
            others: setOf([linked()]),
          }),
        () => encodeObject(pointer, { to: linked() }),
      ])();
      blobs.push(root);
      return root;
    });
    await store.commit({ roots: committed });
  }
}

function fieldsOf(rowSchema: SchemaObject, type: string, withOptional = false): string[] {
  return Object.entries(rowSchema.fields)
    .filter(([, field]) => field.type === type && (withOptional || field.optional !== true))
    .map(([name]) => name);
}

function requireRows(collection: Any): Any {
  if (!isRows(collection)) throw new NoCandidate();
  return collection;
}

/** why: `query` refuses a union of rows of two schemas, and a step that would make one is not chosen. */
function uniteCollections(one: Any, other: Any): Any {
  if (isRows(one) && isRows(other) && one.rowSchema.link !== other.rowSchema.link) throw new NoCandidate();
  return one.union(other);
}

const optionalFieldsOf = (rowSchema: SchemaObject): string[] =>
  Object.entries(rowSchema.fields)
    .filter(([, field]) => field.optional === true)
    .map(([name]) => name);

function rowsTakenOf(random: Random, rows: Any): Any {
  const arrays = fieldsOf(rows.rowSchema, "array");
  const taken = random.chance(0.5) && arrays.length > 0 ? several : random.pick(schemasTaken);
  if (taken === several && arrays.length === 0) return rowsTakenOf(random, rows);
  return rows.rowsTaking(taken, (taking: Any) =>
    Object.entries(taken.fields).map(([name, field]) => {
      const withOptional = field.optional === true;
      const fields: Any[] = fieldsOf(rows.rowSchema, field.type, withOptional).map((each) => taking.field(name, each));
      if (field.type === "link") fields.push(taking.link(name));
      for (const linkField of fieldsOf(rows.rowSchema, "link", withOptional)) {
        const typeLinked = rows.memberType.typeLinkedAt(linkField);
        if (typeLinked instanceof RowType)
          for (const each of fieldsOf(typeLinked.rowSchema, field.type, withOptional))
            fields.push(taking.fieldAt(name, linkField, each));
      }
      return random.pick(fields);
    }),
  );
}

const collectionOfStore = (random: Random): Any =>
  random.pick<() => Blobs>([
    () => heldBlobs,
    () => committedBlobs,
    () => heldObjects,
    () => committedRoots,
    () => roots,
    ...schemasHeld.map((each) => () => heldBlobs.rowsOf(each)),
    ...schemasHeld.map((each) => () => roots.rowsOf(each)),
    () => heldBlobs.rowsOfFunction(placesOfObject),
    () => heldObjects.objectRows(),
    () => heldBlobs.blobRows(),
  ])();

const rootsKeptOf = (random: Random): Any =>
  random.pick<() => Blobs>([
    () => committedRoots.rowsWithin("revision", 1, 2),
    () => committedRoots.rowsWithin("revision", 2, 3),
    () => committedRoots.orderedBy(descending("revision")).rowsWithin("index", 0, 2).blobsLinkedAt("row"),
    ...schemasHeld.map((each) => () => committedRoots.rowsJoinedAt("root", roots.rowsOf(each)).blobsLinkedAt("left")),
  ])();

function collectionMadeOf(random: Random, collection: Any, otherCollection: () => Any): Any {
  if (random.chance(0.15)) return collection.closure();
  if (random.chance(0.1)) return collection.boundTo(rootsKeptOf(random));
  const ofBlobs: (() => Any)[] = [
    () => collection.linkRows(),
    () =>
      collection.rowsOf(
        isRows(collection) && random.chance(0.7)
          ? collection.rowSchema
          : random.pick([...schemasHeld, ...schemasTaken]),
      ),
    () => collection.objects(),
    () => collection.rowsOfFunction(placesOfObject),
    () => collection.objects().objectRows(),
    () => collection.blobRows(),
    () => uniteCollections(collection, otherCollection()),
    () => uniteCollections(collection, rowsTakenOf(random, requireRows(otherCollection()))),
  ];
  if (!isRows(collection)) return random.pick(ofBlobs)();
  const rows: Any = collection;
  const linkField = () => random.pick(fieldsOf(rows.rowSchema, "link"));
  const lists = [...fieldsOf(rows.rowSchema, "array"), ...fieldsOf(rows.rowSchema, "set")];
  if (lists.length > 0 && random.chance(0.3)) return rows.rowsUnnestedAt(random.pick(lists));
  if (/JoinedAt(Links|Closure)Of$/.test(rows.query.of) && random.chance(0.3)) {
    const reached = rows.blobsLinkedAt("right");
    return random.pick([() => reached, () => reached.objects(), () => reached.rowsOf(random.pick(schemasTaken))])();
  }
  const ordering = (name: string) => (random.chance(0.5) ? ascending(name) : descending(name));
  const sameFieldsOf = (right: Any) => (sides: Any) => {
    const type = random.pick(["link", "link", "integer"]);
    return [
      sides.same(random.pick(fieldsOf(rows.rowSchema, type, true)), random.pick(fieldsOf(right.rowSchema, type, true))),
    ];
  };
  const ofRows: (() => Any)[] = [
    () => rowsTakenOf(random, rows),
    () => rowsTakenOf(random, rows),
    () => uniteCollections(rowsTakenOf(random, rows), rowsTakenOf(random, rows)),
    () => rows.blobsLinkedAt(linkField()),
    () => {
      const field = linkField();
      return rows.collectionLinkedAt(field, rows.memberType.typeLinkedAt(field));
    },
    () => rows.rowsJoinedAt(linkField(), otherCollection()),
    () => rows.rowsJoinedAtLinksOf(linkField()),
    () => rows.rowsJoinedAtClosureOf(linkField()),
    () => rows.rowsJoinedAtLinksOf(linkField()),
    () => rows.rowsJoinedAtClosureOf(linkField()),
    () => {
      const right = requireRows(otherCollection());
      return rows.rowsJoinedWhere(right, sameFieldsOf(right));
    },
    () => {
      const right = requireRows(otherCollection());
      return rows.rowsLeftJoinedWhere(right, sameFieldsOf(right));
    },
    () => rows.orderedBy(...(random.chance(0.8) ? [ordering(random.pick(Object.keys(rows.rowSchema.fields)))] : [])),
    () => rows.orderedBy().rowsWithin("index", 0, 1 + random.below(3)),
    () => rows.rowsUnnestedAt(random.pick(lists)),
    () => {
      const type = random.pick(["integer", "link", "array", "set"]);
      return rows.rowsAtMost(random.pick(fieldsOf(rows.rowSchema, type)), random.pick(fieldsOf(rows.rowSchema, type)));
    },
    () => rows.rowsLacking(random.pick(optionalFieldsOf(rows.rowSchema))),
    () =>
      rows
        .groupedBy(random.pick([...fieldsOf(rows.rowSchema, "link"), ...fieldsOf(rows.rowSchema, "integer")]))
        .rowsOfEachGroup((group: Any) => {
          let given = group;
          const stepCount = 1 + random.below(2);
          for (let step = 0; step < stepCount; step += 1)
            given = collectionDeclaredOf(random, given, () => (random.chance(0.4) ? group : otherCollection()));
          return given;
        }),
  ];
  return random.pick(random.chance(0.8) ? ofRows : ofBlobs)();
}

function collectionDeclaredOf(random: Random, collection: Any, otherCollection: () => Any): Any {
  for (let attempt = 0; attempt < 20; attempt += 1)
    try {
      return collectionMadeOf(random, collection, otherCollection);
    } catch (error) {
      if (!(error instanceof NoCandidate)) throw error;
    }
  return collection;
}

export function randomQuery(random: Random): Blobs {
  const made: Any[] = [collectionOfStore(random), collectionOfStore(random)];
  const stepCount = 1 + random.below(5);
  try {
    for (let step = 0; step < stepCount; step += 1)
      made.push(
        collectionDeclaredOf(random, random.chance(0.75) ? made.at(-1) : random.pick(made), () =>
          random.chance(0.6) ? random.pick(made) : collectionOfStore(random),
        ),
      );
  } catch (cause) {
    throw new Error(`no query is made of seed ${random.seed}`, { cause });
  }
  return made.at(-1);
}
