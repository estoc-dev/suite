import {
  type DataObject,
  type DataOf,
  encodeObject,
  type Link,
  LinkValue,
  readObject,
  type SchemaObject,
  TaggedObject,
  type Value,
} from "@estoc/object";
import { type Reading, settledOutcomeOf, type Task, type Tasks } from "./task.ts";

export interface ActionOutcome<R extends SchemaObject> {
  readonly result: DataObject<R>;
  readonly commits: readonly Link<unknown>[];
}

type Run<Q extends SchemaObject, R extends SchemaObject, E extends object> = (
  request: DataOf<Q>,
  tasks: Tasks,
  environment: E,
) => DataOf<R> | Promise<DataOf<R>>;

/** why: the schema of a request does not say what its links are to; there a link is to anything. */
type TargetSchemas<Q extends SchemaObject> = {
  readonly [K in keyof DataOf<Q>]?: Exclude<DataOf<Q>[K], undefined> extends
    | LinkValue<DataObject<infer S extends SchemaObject>>
    | readonly LinkValue<DataObject<infer S extends SchemaObject>>[]
    ? S
    : never;
};

// why: `perform` reads what an action runs, which nothing outside this package can.
let runOf: <Q extends SchemaObject, R extends SchemaObject, E extends object>(action: Action<Q, R, E>) => Run<Q, R, E>;

export class Action<Q extends SchemaObject, R extends SchemaObject, E extends object = object> {
  readonly requestSchema: Q;
  readonly resultSchema: R;
  readonly targetSchemas: TargetSchemas<Q>;
  readonly #run: Run<Q, R, E>;

  static {
    runOf = (action) => action.#run;
  }

  constructor(requestSchema: Q, resultSchema: R, run: Run<Q, R, E>, targetSchemas: TargetSchemas<Q> = {}) {
    this.requestSchema = requestSchema;
    this.resultSchema = resultSchema;
    this.#run = run;
    this.targetSchemas = targetSchemas;
  }

  taking<K extends keyof DataOf<Q>>(field: K, schema: NonNullable<TargetSchemas<Q>[K]>): Action<Q, R, E> {
    return new Action(this.requestSchema, this.resultSchema, this.#run, { ...this.targetSchemas, [field]: schema });
  }
}

export function actionOver<Q extends SchemaObject, R extends SchemaObject, E extends object = object>(
  requestSchema: Q,
  resultSchema: R,
  run: (request: DataOf<Q>, tasks: Tasks, environment: E) => NoInfer<DataOf<R>> | Promise<NoInfer<DataOf<R>>>,
): Action<Q, R, E> {
  return new Action(requestSchema, resultSchema, run);
}

export function perform<Q extends SchemaObject, R extends SchemaObject>(
  tasks: Tasks,
  action: Action<Q, R>,
  request: DataOf<Q>,
): Promise<ActionOutcome<R>>;
export function perform<Q extends SchemaObject, R extends SchemaObject, E extends object>(
  tasks: Tasks,
  action: Action<Q, R, E>,
  request: DataOf<Q>,
  environment: E,
): Promise<ActionOutcome<R>>;
export async function perform<Q extends SchemaObject, R extends SchemaObject>(
  tasks: Tasks,
  action: Action<Q, R>,
  request: DataOf<Q>,
  environment: object = {},
): Promise<ActionOutcome<R>> {
  // why: the type of a request admits what its schema refuses, such as a field the schema does not name.
  const validRequest = action.requestSchema.validate(request);
  const targetSchemas: { readonly [field: string]: SchemaObject | undefined } = action.targetSchemas;
  const reading = await tasks.reading();
  for (const [field, schema] of Object.entries(targetSchemas)) {
    if (schema === undefined) continue;
    for (const link of linksAt(validRequest[field])) await readObject(reading, link, schema);
  }
  const notingTasks = new NotingTasks(tasks);
  let data: DataOf<R>;
  let commits: readonly Link<unknown>[];
  try {
    data = await runOf(action)(validRequest, notingTasks, environment);
  } finally {
    notingTasks.close();
    // why: an action that throws waits as one that answers does, so once either is given back, no
    // run begun before it still has a batch to put.
    commits = await notingTasks.settledLinks();
  }
  return { result: encodeObject(action.resultSchema, data), commits };
}

function linksAt(value: Value | undefined): Link<unknown>[] {
  const values = Array.isArray(value) ? value : [value];
  return values.filter((each) => each instanceof LinkValue).map(({ link }) => link);
}

class NotingTasks implements Tasks {
  readonly #tasks: Tasks;
  readonly #links: Link<unknown>[] = [];
  readonly #runs: Promise<void>[] = [];
  #isClosed = false;

  constructor(tasks: Tasks) {
    this.#tasks = tasks;
  }

  reading(): Promise<Reading> {
    return this.#tasks.reading();
  }

  run<O>(task: Task<O>): Promise<Awaited<O>> {
    // why: the answer waits for each run begun before it, so what such a run proposes late is still
    // among the commits of the answer.
    const isBegunAfterAnswer = this.#isClosed;
    let proposedLinks: readonly Link<unknown>[] = [];
    const output = this.#tasks.run({
      async outcomeAt(reading) {
        const outcome = await settledOutcomeOf(task, reading);
        if (outcome.batch === undefined) return outcome;
        if (isBegunAfterAnswer) throw new Error("a task run after the action answered proposes no batch");
        // why: read once, since an iterable may give its links only the first time.
        const roots = [...(outcome.batch.roots ?? [])];
        const statements = [...(outcome.batch.statements ?? [])];
        proposedLinks = [...roots, ...statements].map((target) =>
          target instanceof TaggedObject ? target.link : target,
        );
        return { output: outcome.output, batch: { ...outcome.batch, roots, statements } };
      },
    });
    this.#runs.push(
      output.then(
        () => {
          // why: one at a time, since a batch may give more links than a call takes arguments.
          for (const link of proposedLinks) this.#links.push(link);
        },
        // why: a run that fails notes nothing, and what ran it is given the failure.
        () => undefined,
      ),
    );
    return output;
  }

  close(): void {
    this.#isClosed = true;
  }

  async settledLinks(): Promise<readonly Link<unknown>[]> {
    await Promise.all(this.#runs);
    return this.#links;
  }
}
