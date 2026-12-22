/**
 * why: SQLite reads the name of a file as a URI, and the file system of the origin reads a directory by the
 * names between each `/`. Names of these characters alone are the same names to both.
 */
export const namePattern = "[A-Za-z0-9_-]+";
const directoryPattern = new RegExp(`^(/${namePattern})+$`);

export function checkedDirectory(directory: string): string {
  if (!directoryPattern.test(directory))
    throw new Error(`${JSON.stringify(directory)} is not a path of names of letters, digits, "-" and "_"`);
  return directory;
}

export const lockNameOf = (directory: string): string => `the files under ${directory}`;

/**
 * why: a browser deletes no file that a worker has open, and a worker that opened a directory has its files
 * open, and holds its lock, until it ends. So the lock is waited for, and with it every such worker.
 */
export async function clearOriginDirectory(path: string): Promise<void> {
  const names = checkedDirectory(path).slice(1).split("/");
  await navigator.locks.request(lockNameOf(path), async () => {
    let directory = await navigator.storage.getDirectory();
    for (const name of names) directory = await directory.getDirectoryHandle(name, { create: true });
    const entryNames: string[] = [];
    for await (const entryName of directory.keys()) entryNames.push(entryName);
    for (const entryName of entryNames) await directory.removeEntry(entryName, { recursive: true });
  });
}
