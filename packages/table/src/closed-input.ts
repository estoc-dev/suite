import type { Closed, Collection } from "@estoc/collection";
import { type Blob, DecodedObject, type Scope } from "@estoc/object";
import { collectDefinitions, type MemberType, type Query, RowType } from "@estoc/query";
import { quoted, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf, rowSchemaOf } from "./columns.ts";
import { columnsOf, valuesOf } from "./filled-tables.ts";
import type { StatementInput } from "./statement-input.ts";

const [heldBlobsName, linksOfHeldName] = [verbatim("temp._heldBlobs"), verbatim("temp._linksOfHeld")];

const nameOfInput = ({ node }: Query): Sql => sql`temp.${quoted(`_input ${node.object.link}`)}`;

const inputsReadBy = (query: Query): Query[] =>
  collectDefinitions(query).filter((definition): definition is Query => definition.node.of === "input");

function sqlValuesOfMember(memberType: MemberType, root: Blob): Sql {
  if (!(memberType instanceof RowType)) return sql`${memberType.parseMember(root).link}`;
  const row = memberType.parseMember(root);
  return sql`${row.link} ${valuesOf(memberType.rowSchema, row)}`;
}

/** must: create the tables that a query reads before a statement of it is run, and drop them in the same transaction. */
export class ClosedInput implements StatementInput {
  readonly rowsMade = undefined;
  readonly heldBlobs = sql`SELECT link FROM ${heldBlobsName}`;
  readonly #roots: Collection<Blob>;
  readonly #blobs: Collection<Blob>;

  private constructor(roots: Collection<Blob>, blobs: Collection<Blob>) {
    this.#roots = roots;
    this.#blobs = blobs;
  }

  static async readFrom(closed: Closed<Collection<Blob>>): Promise<ClosedInput> {
    return new ClosedInput(await closed.readRoots(), await closed.readBlobs());
  }

  /** why: the blobs read, and not the collection that they were read of, which may read them all again for each link. */
  get scope(): Scope {
    return { get: async (link) => this.#blobs.get(link) };
  }

  sqlMembersReadAs(query: Query): Sql {
    return sql`SELECT * FROM ${nameOfInput(query)}`;
  }

  sqlLinksOfHeldIn(): Sql {
    return linksOfHeldName;
  }

  membersKeptOf(): undefined {
    return undefined;
  }

  hasFilledTablesOf(): boolean {
    return false;
  }

  *sqlCreatingTablesReadBy(query: Query): Iterable<Sql> {
    yield sql`CREATE TABLE ${heldBlobsName} (link TEXT PRIMARY KEY) WITHOUT ROWID`;
    yield sql`
      CREATE TABLE ${linksOfHeldName} (object TEXT NOT NULL, link TEXT NOT NULL, PRIMARY KEY (object, link))
      WITHOUT ROWID`;
    for (const blob of this.#blobs) {
      yield sql`INSERT INTO ${heldBlobsName} VALUES (${blob.link})`;
      for (const link of blob instanceof DecodedObject ? blob.links : [])
        yield sql`INSERT OR IGNORE INTO ${linksOfHeldName} VALUES (${blob.link}, ${link})`;
    }
    for (const input of inputsReadBy(query)) {
      const [name, columns] = [nameOfInput(input), columnsOf(rowSchemaOf(input))];
      yield sql`CREATE TABLE ${name} (${columnOf()} TEXT PRIMARY KEY ${columns}) WITHOUT ROWID`;
      for (const root of this.#roots)
        yield sql`INSERT INTO ${name} (${columnOf()} ${columns}) VALUES (${sqlValuesOfMember(input.memberType, root)})`;
    }
  }

  sqlDroppingTablesReadBy(query: Query): Sql[] {
    return [heldBlobsName, linksOfHeldName, ...inputsReadBy(query).map(nameOfInput)].map(
      (name) => sql`DROP TABLE ${name}`,
    );
  }
}
