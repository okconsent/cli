/**
 * The entries a proposal adds because a proposed entry names them in
 * `proposeWith`: a part that has to wait for consent beside a service that
 * never waits, which a scan may not see by a signal of its own. Unlike
 * `implies` it says nothing about recognition or a family. No Zod and no I/O
 * here: the scanner and the catalog loader take the entries as arguments.
 */

interface Member {
  id: string;
  proposeWith?: readonly string[] | undefined;
}

/**
 * The ids given, then each entry one of them names in `proposeWith` that is
 * not there yet, once, in the order named. One step: an added entry's own
 * `proposeWith` adds nothing.
 */
export function withProposed(
  entries: readonly Member[],
  ids: readonly string[],
): string[] {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const result = [...ids];
  for (const id of ids) {
    for (const named of byId.get(id)?.proposeWith ?? []) {
      if (!result.includes(named)) result.push(named);
    }
  }
  return result;
}

/** One message per `proposeWith` id that is no entry; empty means none. */
export function proposeWithProblems(entries: readonly Member[]): string[] {
  const known = new Set(entries.map((entry) => entry.id));
  return entries.flatMap((entry) =>
    (entry.proposeWith ?? [])
      .filter((id) => !known.has(id))
      .map(
        (id) =>
          `Catalog entry ${entry.id} is proposed with "${id}", which is no entry`,
      ),
  );
}
