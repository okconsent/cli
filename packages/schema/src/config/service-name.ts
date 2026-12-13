/**
 * The one place that decides a service's name on a screen, in an email, in
 * the banner and in the legal texts. No Zod here, so the banner's script can
 * use it.
 */

/**
 * What a service's names are made of: its name, and the name its disclosure
 * gives in a language where it has one. A catalog entry, a configuration's
 * service and every API answer that carries a service have these fields.
 */
export type ServiceNames = {
  name: string;
  disclosure?:
    | Partial<Record<string, { name?: string | undefined } | undefined>>
    | undefined;
};

/**
 * A service's name in one language: the name its disclosure gives in that
 * language, where it has one (a label of ours, such as „Shopify Präferenzen“),
 * else its name. Vendors' product names have none and read the same in every
 * language.
 */
export function serviceName(service: ServiceNames, language: string): string {
  return service.disclosure?.[language]?.name ?? service.name;
}

/**
 * Only a service's names, in every language it has one: what an answer
 * carries so that each reader picks its own language with `serviceName`.
 */
export function namesOf(service: ServiceNames): {
  name: string;
  disclosure?: Record<string, { name: string }>;
} {
  const disclosure: Record<string, { name: string }> = {};
  for (const [language, texts] of Object.entries(service.disclosure ?? {})) {
    if (texts?.name !== undefined) disclosure[language] = { name: texts.name };
  }
  return Object.keys(disclosure).length > 0
    ? { name: service.name, disclosure }
    : { name: service.name };
}

/**
 * `serviceName` of names stored as JSON, such as an approval's `named`: an
 * object with its `name` and the disclosure's names (`namesOf`), or, as older
 * rows stored it, the name itself. Null: no name there.
 */
export function storedServiceName(
  value: unknown,
  language: string,
): string | null {
  if (typeof value === "string") return value;
  if (!isRecord(value) || typeof value.name !== "string") return null;
  const text = isRecord(value.disclosure)
    ? value.disclosure[language]
    : undefined;
  const name = isRecord(text) ? text.name : undefined;
  return serviceName(
    typeof name === "string"
      ? { name: value.name, disclosure: { [language]: { name } } }
      : { name: value.name },
    language,
  );
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * A service the owner gave a name of their own: that name in every language,
 * so the catalog's names per language no longer apply. The rest of its
 * disclosure stays.
 */
export function renamed<T extends ServiceNames>(service: T, name: string): T {
  if (!service.disclosure) return { ...service, name };
  const disclosure: NonNullable<ServiceNames["disclosure"]> = {};
  for (const [language, texts] of Object.entries(service.disclosure)) {
    if (!texts) continue;
    const { name: _dropped, ...rest } = texts;
    if (Object.keys(rest).length > 0) disclosure[language] = rest;
  }
  const copy: ServiceNames = { ...service, name };
  if (Object.keys(disclosure).length > 0) copy.disclosure = disclosure;
  else delete copy.disclosure;
  return copy as T;
}
