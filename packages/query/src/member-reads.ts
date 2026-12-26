import { type Closed, Collection, readClosedCollection } from "@estoc/collection";
import {
  BareLink,
  type Blob,
  Closure,
  checkObject,
  DataObject,
  type DataOf,
  encodeObject,
  isValueList,
  type Link,
  MalformedObject,
  memberOf,
  Reference,
  type SchemaObject,
  TaggedObject,
} from "@estoc/object";
import { linkSchema } from "./blob-rows.ts";
import type { Blobs, MemberOf, Rows } from "./collection.ts";
import { type Grouping, refusalOfGroupRead, requireEachGroupGiven } from "./groups.ts";
import { joinedRowSchema, leftJoinedRowSchema } from "./joins.ts";
import { linkTo } from "./links.ts";
import { type MemberType, ObjectType, RowType } from "./member-type.ts";
import { FunctionTable } from "./named-function.ts";
import { orderedRowSchema } from "./ordering.ts";
import type { SnapshotReads } from "./queryable.ts";
import type { TakenField } from "./taken-fields.ts";
import { unnestedRowSchema } from "./unnesting.ts";
import { compareValues, holdSame } from "./value-order.ts";

type Row = DataObject<SchemaObject>;
type FieldValue = DataOf<SchemaObject>[string];

type RowsOfGroups = ReadonlyMap<Link<unknown>, Collection<Blob>>;

const valueAt = (row: Row, field: string): FieldValue | undefined => memberOf(row.data, field);

const referenceTo = (row: Row): Reference<Row> => Reference.fromBlob(row);

function objectOf(blob: Blob): TaggedObject {
  const object = checkObject(blob);
  if (object instanceof MalformedObject) throw new Error(`${blob.link} is not an object: ${object.reason}`);
  return object;
}

function memberOfType(blob: Blob, memberType: MemberType): Blob {
  if (memberType instanceof RowType) return new DataObject(objectOf(blob), memberType.rowSchema);
  return memberType instanceof ObjectType ? objectOf(blob) : blob;
}

/**
 * why: asked of what the collection is declared of, and not where a group or a function is read, so what the
 * members and the functions given do not give is refused whatever members there are.
 */
function requireReadOfMembers(collection: Blobs, functions: FunctionTable): void {
  requireEachGroupGiven(collection);
  const visited = new Set<Link<unknown>>();
  const visit = ({ query }: Blobs | Grouping): void => {
    if (visited.has(query.object.link)) return;
    visited.add(query.object.link);
    if (query.of === "rowsOfFunction") functions.functionNamed(query.name, query.rowSchema);
    query.dependencies.forEach(visit);
  };
  visit(collection);
}

/**
 * - why: reads the members it is given and no store, so what a query gives is told of its input alone, and the
 *   members one query gives are the input of another.
 * - must: the caller keeps the input readable while a query is read, and for as long as links are followed from
 *   the members given, the collection given is split, or it is the input of another query.
 */
export class MemberReads implements SnapshotReads {
  readonly #input: Closed<Collection<Blob>>;
  readonly #functions: FunctionTable;

  constructor(input: Closed<Collection<Blob>>, functions: FunctionTable = new FunctionTable([])) {
    this.#input = input;
    this.#functions = functions;
  }

  async membersOf<C extends Blobs>(collection: C): Promise<Closed<Collection<MemberOf<C>>>> {
    requireReadOfMembers(collection, this.#functions);
    return readClosedCollection(await this.#membersOf(collection, new Map()));
  }

  async rowsOf<S extends SchemaObject>(rows: Rows<S>): Promise<DataObject<S>[]> {
    const { members } = await (await this.membersOf(rows)).readRoots();
    return [...members.values()];
  }

  async rowCountOf(collection: Blobs): Promise<number> {
    const { members } = await (await this.membersOf(collection)).readRoots();
    return members.size;
  }

  async #membersOf<C extends Blobs>(collection: C, rowsOfGroups: RowsOfGroups): Promise<Collection<MemberOf<C>>> {
    const members = new Collection(await this.#membersGivenBy(collection, rowsOfGroups));
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: the members that the query of a collection gives are of the class of the collection, which tells their type.
    return members as Collection<MemberOf<C>>;
  }

  async #rowsOf(rows: Rows<SchemaObject>, rowsOfGroups: RowsOfGroups): Promise<Row[]> {
    return [...(await this.#membersOf(rows, rowsOfGroups)).members.values()];
  }

  async #membersGivenBy(collection: Blobs, rowsOfGroups: RowsOfGroups): Promise<Iterable<Blob>> {
    const { query } = collection;
    switch (query.of) {
      case "input":
        return Array.from((await this.#input.readRoots()).members.values(), (member) =>
          memberOfType(member, query.memberType),
        );
      case "closureOf": {
        const members = await readClosedCollection(await this.#membersOf(query.collection, rowsOfGroups));
        return (await members.readBlobs()).members.values();
      }
      case "membersOf": {
        const given: Blob[] = [];
        for (const member of (await this.#membersOf(query.collection, rowsOfGroups)).members.values())
          given.push(...(await query.memberFunction.membersGivenOf(member)));
        return given;
      }
      case "rowsOfFunction": {
        const namedFunction = this.#functions.functionNamed(query.name, query.rowSchema);
        const given: Blob[] = [];
        for (const member of (await this.#membersOf(query.collection, rowsOfGroups)).members.values()) {
          const object = checkObject(member);
          if (object instanceof TaggedObject)
            given.push(...(await namedFunction.rowsGivenOf(await Closure.readFrom(object))));
        }
        return given;
      }
      case "linkRows":
        return Array.from((await this.#membersOf(query.collection, rowsOfGroups)).members.values(), (member) =>
          encodeObject(linkSchema(), { link: linkTo(member) }),
        );
      case "membersLinkedAt": {
        const linked: Blob[] = [];
        for (const row of await this.#rowsOf(query.rows, rowsOfGroups)) {
          const reference = valueAt(row, query.field);
          if (reference instanceof Reference) linked.push(memberOfType(await reference.read(), query.memberType));
        }
        return linked;
      }
      case "rowsUnion": {
        const united: Blob[] = [];
        for (const rows of query.rows) united.push(...(await this.#membersOf(rows, rowsOfGroups)).members.values());
        return united;
      }
      case "rowsOfEachGroup": {
        const { grouping, membersGiven } = query;
        const { rows, field, object } = grouping.query;
        const groups = Map.groupBy(await this.#rowsOf(rows, rowsOfGroups), (row) => {
          const key = valueAt(row, field);
          return key instanceof BareLink ? key.link : key;
        });
        const given: Blob[] = [];
        for (const rowsOfGroup of groups.values()) {
          const rowsOfGroupsWithin = new Map([...rowsOfGroups, [object.link, new Collection(rowsOfGroup)]]);
          given.push(...(await this.#membersOf(membersGiven, rowsOfGroupsWithin)).members.values());
        }
        return given;
      }
      case "rowsOfGroup": {
        const rowsOfGroup = rowsOfGroups.get(query.grouping.query.object.link);
        if (rowsOfGroup === undefined) throw refusalOfGroupRead(query.grouping);
        return rowsOfGroup.members.values();
      }
      case "rowsTaking": {
        const taken: Blob[] = [];
        for (const row of await this.#rowsOf(query.rows, rowsOfGroups)) {
          const data: { [rowField: string]: FieldValue } = {};
          for (const takenField of query.taken) {
            const value = await valueTakenOf(row, query.rows.query.memberType, takenField);
            if (value !== undefined) data[takenField.object.data.rowField] = value;
          }
          taken.push(encodeObject(query.rowSchema, data));
        }
        return taken;
      }
      case "rowsJoinedAt": {
        const right = await this.#membersOf(query.right, rowsOfGroups);
        return (await this.#rowsOf(query.left, rowsOfGroups)).flatMap((row) => {
          const reference = valueAt(row, query.field);
          const linked = reference instanceof BareLink ? right.members.get(reference.link) : undefined;
          return linked === undefined
            ? []
            : [encodeObject(joinedRowSchema(), { left: referenceTo(row), right: linkTo(linked) })];
        });
      }
      case "rowsJoinedAtLinksOf":
      case "rowsJoinedAtClosureOf": {
        const joined: Blob[] = [];
        for (const row of await this.#rowsOf(query.left, rowsOfGroups)) {
          const reference = valueAt(row, query.field);
          const linked = reference instanceof Reference ? checkObject(await reference.read()) : undefined;
          if (!(linked instanceof TaggedObject)) continue;
          const reached =
            query.of === "rowsJoinedAtClosureOf"
              ? (await Closure.readFrom(linked)).blobs.values()
              : await Promise.all(Array.from(new Set(linked.links), (link) => linked.readLinkedBlob(link)));
          for (const each of reached)
            joined.push(encodeObject(joinedRowSchema(), { left: referenceTo(row), right: linkTo(each) }));
        }
        return joined;
      }
      case "rowsJoinedWhere": {
        const right = await this.#rowsOf(query.right, rowsOfGroups);
        return (await this.#rowsOf(query.left, rowsOfGroups)).flatMap((row) =>
          rowsHoldingSame(row, right, query.same).map((other) =>
            encodeObject(joinedRowSchema(), { left: referenceTo(row), right: linkTo(other) }),
          ),
        );
      }
      case "rowsLeftJoinedWhere": {
        const right = await this.#rowsOf(query.right, rowsOfGroups);
        return (await this.#rowsOf(query.left, rowsOfGroups)).flatMap((row) => {
          const others = rowsHoldingSame(row, right, query.same);
          if (others.length === 0) return [encodeObject(leftJoinedRowSchema(), { left: referenceTo(row) })];
          return others.map((other) =>
            encodeObject(leftJoinedRowSchema(), { left: referenceTo(row), right: referenceTo(other) }),
          );
        });
      }
      case "rowsOrderedBy": {
        const { rows, by } = query;
        const fieldsInBy = by.map(({ object }) => object.data.field);
        // why: rows that hold the same under each field of `by` go by their other fields, and rows of one schema
        // that hold the same under every field are one row, so the order is one whatever order the rows came in.
        const fields = [
          ...by.map(({ of, object }) => ({ field: object.data.field, sign: of === "descending" ? -1 : 1 })),
          ...Object.keys(rows.rowSchema.fields)
            .filter((field) => !fieldsInBy.includes(field))
            .map((field) => ({ field, sign: 1 })),
        ];
        const inOrder = (await this.#rowsOf(rows, rowsOfGroups)).toSorted((one, other) => {
          for (const { field, sign } of fields) {
            const compared = compareValues(valueAt(one, field), valueAt(other, field));
            if (compared !== 0) return sign * compared;
          }
          return 0;
        });
        return inOrder.map((row, index) => encodeObject(orderedRowSchema(), { index, row: referenceTo(row) }));
      }
      case "rowsUnnestedAt":
        return (await this.#rowsOf(query.rows, rowsOfGroups)).flatMap((row) => {
          const items = valueAt(row, query.field);
          if (items === undefined || !isValueList(items)) return [];
          return items.flatMap((item, index) =>
            item instanceof Reference
              ? [encodeObject(unnestedRowSchema(), { row: referenceTo(row), index, item })]
              : [],
          );
        });
      case "rowsWhere":
        return (await this.#rowsOf(query.rows, rowsOfGroups)).filter((row) => {
          const value = valueAt(row, query.field);
          return (value instanceof BareLink ? value.link : value) === query.comparedValue;
        });
      case "rowsWithin":
        return (await this.#rowsOf(query.rows, rowsOfGroups)).filter((row) => {
          const value = valueAt(row, query.field);
          return typeof value === "number" && value >= query.start && value < query.end;
        });
      case "rowsAtMost":
        return (await this.#rowsOf(query.rows, rowsOfGroups)).filter((row) => {
          const [value, bound] = [valueAt(row, query.field), valueAt(row, query.boundField)];
          return value !== undefined && bound !== undefined && compareValues(value, bound) <= 0;
        });
      case "rowsLacking":
        return (await this.#rowsOf(query.rows, rowsOfGroups)).filter((row) => valueAt(row, query.field) === undefined);
    }
  }
}

function rowsHoldingSame(
  row: Row,
  others: readonly Row[],
  same: readonly { readonly data: { readonly field: string; readonly rightField: string } }[],
): Row[] {
  return others.filter((other) =>
    same.every(({ data }) => holdSame(valueAt(row, data.field), valueAt(other, data.rightField))),
  );
}

async function valueTakenOf(row: Row, typeRead: MemberType, takenField: TakenField): Promise<FieldValue | undefined> {
  switch (takenField.of) {
    case "link":
      return referenceTo(row);
    case "field":
      return valueAt(row, takenField.object.data.name);
    case "fieldAt": {
      const { link, name } = takenField.object.data;
      const [reference, typeLinked] = [valueAt(row, link), typeRead.typeLinkedAt(link)];
      if (!(reference instanceof Reference && typeLinked instanceof RowType)) return undefined;
      return valueAt(new DataObject(objectOf(await reference.read()), typeLinked.rowSchema), name);
    }
  }
}
