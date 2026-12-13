/**
 * A hosted platform's family of entries: the platform and the entries it
 * `implies` (its parts in other categories, such as its analytics), recognised
 * together. No Zod and no I/O here: the scanner and the catalog loader take
 * the entries as arguments.
 */

interface Member {
  id: string;
  implies?: readonly string[] | undefined;
  /** The entry's own signals (`detect`), where the caller has them. */
  detect?: Readonly<Record<string, readonly string[]>> | undefined;
  /** Its iframes' addresses, which count in its first tier as `detect` does. */
  embed?: { iframeUrls?: readonly string[] | undefined } | undefined;
  /** The platform's consent interface it is handed to, where the caller has it. */
  consentInterface?: unknown;
  /** Its rules that count only beside its family's signal, where the caller has them. */
  corroborated?: { scriptUrls: readonly string[] } | undefined;
  /** What it holds by address, where the caller has it. */
  block?:
    | {
        resources: readonly { pattern: string }[];
        network: readonly { pattern: string }[];
      }
    | undefined;
}

/**
 * Whether a URL pattern is the root address of a named host, exactly or with
 * any query: `https://log.example.com/` or `https://log.example.com/?*`. It
 * names no file, so only a part of a hosted platform's family that holds
 * exactly that address may name it in `corroborated.scriptUrls`
 * (`familyProblems`), such as the root a platform's logger sends to.
 */
export function namesRootAddress(pattern: string): boolean {
  return /^https?:\/\/[^/*?]+\/(\?\*)?$/.test(pattern);
}

/** The `detect` lists an embed on any page can set (`EMBEDDABLE_DETECT` in `rules.ts`, which holds Zod). */
const EMBEDDABLE = ["globals", "storageKeys", "hosts"] as const;

/**
 * The family of each id: the same key for every entry linked by `implies`, in
 * either direction and through any number of entries; an id the list does not
 * have, or an entry that implies nothing and is implied by none, is alone.
 */
export function familyOf(entries: readonly Member[]): (id: string) => string {
  const parent = new Map<string, string>();
  const root = (id: string): string => {
    const up = parent.get(id);
    if (up === undefined || up === id) return id;
    const top = root(up);
    parent.set(id, top);
    return top;
  };
  const join = (a: string, b: string) => {
    const [x, y] = [root(a), root(b)].sort();
    if (x !== undefined && y !== undefined && x !== y) parent.set(y, x);
  };
  for (const entry of entries) {
    for (const implied of entry.implies ?? []) join(entry.id, implied);
  }
  return root;
}

/**
 * Whether an entry of `entries` is of a hosted platform's family: it implies
 * others, another entry implies it, or it is handed to a platform's consent
 * interface (`consentInterface`). The one place this is decided for the
 * catalog's checks, the scanner and the API's shared hosts.
 */
export function platformFamilyMember(
  entries: readonly Member[],
): (entry: Member) => boolean {
  const implied = new Set(entries.flatMap((entry) => entry.implies ?? []));
  return (entry) =>
    (entry.implies?.length ?? 0) > 0 ||
    implied.has(entry.id) ||
    entry.consentInterface !== undefined;
}

/**
 * The ids recognised once the entries the recognised ones imply are added,
 * also through an implied entry's own `implies`. Ids the list does not have
 * are not added.
 */
export function withImplied(
  entries: readonly Member[],
  recognised: Iterable<string>,
): Set<string> {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const result = new Set(recognised);
  const queue = [...result];
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    for (const implied of byId.get(id)?.implies ?? []) {
      if (byId.has(implied) && !result.has(implied)) {
        result.add(implied);
        queue.push(implied);
      }
    }
  }
  return result;
}

/**
 * The services or entries handed to a platform's purpose that an earlier one
 * of the list is handed to already (`consentInterface`, the same type and
 * purpose): each with its index and the id of the first. A platform's purpose
 * stands for one service, in a configuration as in the catalog.
 */
export function repeatedInterfaces(
  list: readonly {
    id: string;
    consentInterface?: { type: string; purpose: string } | undefined;
  }[],
): { index: number; first: string; type: string; purpose: string }[] {
  const firsts = new Map<string, string>();
  return list.flatMap(({ id, consentInterface }, index) => {
    if (!consentInterface) return [];
    const { type, purpose } = consentInterface;
    const key = `${type} ${purpose}`;
    const first = firsts.get(key);
    if (first === undefined) {
      firsts.set(key, id);
      return [];
    }
    return [{ index, first, type, purpose }];
  });
}

/**
 * What is wrong with the catalog's `implies`: an id that is no entry, an entry
 * two platforms imply (one from each of two entries no other implies), or an
 * entry that implies itself through others. One message per problem; empty
 * means none.
 */
export function familyProblems(entries: readonly Member[]): string[] {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const problems: string[] = [];
  for (const entry of entries) {
    for (const implied of entry.implies ?? []) {
      if (!byId.has(implied)) {
        problems.push(
          `Catalog entry ${entry.id} implies "${implied}", which is no entry`,
        );
      }
    }
  }
  const implied = new Set(entries.flatMap((entry) => entry.implies ?? []));
  // An entry with no signal of its own is recognised only through the entry
  // that implies it; one implied is of a family, whose signals an embed cannot
  // set (the entry schema checks the others).
  for (const entry of entries) {
    if (!entry.detect) continue;
    const lists = Object.values(entry.detect);
    if (!implied.has(entry.id) && lists.every((list) => list.length === 0)) {
      problems.push(
        `Catalog entry ${entry.id} has no detect rule, and no entry implies it`,
      );
    }
    const embeddable = [
      ...EMBEDDABLE.filter(
        (list) => (entry.detect?.[list]?.length ?? 0) > 0,
      ).map((list) => `detect.${list}`),
      ...((entry.embed?.iframeUrls?.length ?? 0) > 0
        ? ["embed.iframeUrls"]
        : []),
    ];
    if (implied.has(entry.id) && embeddable.length > 0) {
      problems.push(
        `Catalog entry ${entry.id} detects by ${embeddable.join(", ")}: an entry of a hosted platform's family is known by its cookies and paths, which an embed cannot set`,
      );
    }
  }
  // A root address names no file: only a part of a family may name one, and
  // only one it holds exactly. (A part handed to a consent interface holds
  // nothing by address, so the entry schema lets no root through for it.)
  const member = platformFamilyMember(entries);
  for (const entry of entries) {
    const part = member(entry);
    const held = new Set(
      [...(entry.block?.resources ?? []), ...(entry.block?.network ?? [])].map(
        (rule) => rule.pattern,
      ),
    );
    for (const pattern of entry.corroborated?.scriptUrls ?? []) {
      if (!namesRootAddress(pattern)) continue;
      if (!part) {
        problems.push(
          `Catalog entry ${entry.id} names the root address ${pattern} in corroborated.scriptUrls: only a part of a hosted platform's family may, as a root names no file`,
        );
      } else if (!held.has(pattern)) {
        problems.push(
          `Catalog entry ${entry.id} names the root address ${pattern} in corroborated.scriptUrls without holding exactly that address in block.resources or block.network`,
        );
      }
    }
  }
  // An entry belongs to one platform's family: implied from two roots (entries
  // no other implies), it would join both families into one.
  const rootsOf = new Map<string, Set<string>>();
  for (const root of entries.filter((entry) => !implied.has(entry.id))) {
    for (const id of withImplied(entries, [root.id])) {
      if (id !== root.id) {
        rootsOf.set(id, (rootsOf.get(id) ?? new Set()).add(root.id));
      }
    }
  }
  for (const [id, roots] of rootsOf) {
    if (roots.size > 1) {
      problems.push(
        `Catalog entry ${id} is implied by two families: ${[...roots].sort().join(", ")}`,
      );
    }
  }
  // Depth first; a cycle is reported once, from where it was first entered.
  const done = new Set<string>();
  const cycleFrom = (id: string, path: string[]): string[] | undefined => {
    if (path.includes(id)) return [...path.slice(path.indexOf(id)), id];
    if (done.has(id)) return undefined;
    for (const implied of byId.get(id)?.implies ?? []) {
      const cycle = cycleFrom(implied, [...path, id]);
      if (cycle) return cycle;
    }
    done.add(id);
    return undefined;
  };
  for (const entry of entries) {
    const cycle = done.has(entry.id) ? undefined : cycleFrom(entry.id, []);
    if (cycle) {
      problems.push(
        `Catalog entry ${cycle[0]} implies itself: ${cycle.join(", ")}`,
      );
      for (const id of cycle) done.add(id);
    }
  }
  return problems;
}
