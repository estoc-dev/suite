export interface Problem {
  readonly path: readonly string[];
  readonly message: string;
}

export function describeProblems(problems: readonly Problem[]): string {
  return problems
    .map(({ path, message }) => (path.length === 0 ? message : `${JSON.stringify(path)}: ${message}`))
    .join("; ");
}
