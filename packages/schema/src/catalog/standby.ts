/**
 * Well-known video and map players are held behind a placeholder even where
 * the scan missed them. The platform adds them where it
 * delivers a configuration, never to what is stored: the owner's drafts, lists,
 * legal texts and checks know only what the scan found, and a later scan that
 * finds one makes it the site's own service.
 */

import { DEFAULT_TEXTS } from "../config/default-texts";
import type { ConfigService, Language } from "../config/types";
import { CONFIG_LIMITS } from "../limits";
import { configServiceOf } from "./config-service";
import type { CatalogEntry } from "./entry";

/** The catalog's ids of the players on stand-by, in the order they are added. */
export const STANDBY_PLAYERS = ["youtube", "vimeo", "google-maps"] as const;

/**
 * The players on stand-by held like any service that needs consent, their
 * script and images too: a site's own code may load YouTube's player script
 * and thumbnails before any choice.
 */
const HELD_WHOLE: readonly string[] = ["youtube"];

/**
 * The players on stand-by as a configuration's services, from the catalog's
 * entries (one it lacks, or one without frames, is left out). Each holds its
 * frames (`embed.iframeUrls`), and a held frame always gets a placeholder.
 * YouTube holds its script and images too (`HELD_WHOLE`), with the notice for
 * a held script that has no frame or image placeholder on the page, so the
 * visitor can still load what the site's own code waits for. The other
 * players' scripts, images and requests stay open. Facts and disclosure are
 * the catalog's; `standby` marks it.
 */
export function standbyPlayersOf(
  entries: readonly CatalogEntry[],
): ConfigService[] {
  return STANDBY_PLAYERS.flatMap((id) => {
    const entry = entries.find((candidate) => candidate.id === id);
    const frames = entry?.embed?.iframeUrls;
    if (!entry?.embed || !frames) return [];
    const { consentMode: _signals, ...service } = configServiceOf(entry);
    const whole = HELD_WHOLE.includes(id);
    return [
      {
        ...service,
        requiresConsent: true,
        block: {
          action: entry.block.action,
          resources: whole
            ? entry.block.resources
            : frames.map((pattern) => ({ pattern })),
          functions: [],
          cookies: [],
          storageKeys: [],
          network: whole ? entry.block.network : [],
        },
        ...(whole && { embed: { ...entry.embed, notice: true as const } }),
        facts: entry.facts,
        standby: true,
      },
    ];
  });
}

/**
 * `texts` with the default label and description of each of `categories` a
 * language has none for: the settings name the category of a player on
 * stand-by the visitor allowed, which need not be one the site uses.
 */
function withCategoryTexts(texts: unknown, categories: readonly string[]) {
  if (typeof texts !== "object" || texts === null) return texts;
  return Object.fromEntries(
    Object.entries(texts).map(([language, copy]) => {
      const defaults = DEFAULT_TEXTS[language as Language]?.categories as
        | Record<string, unknown>
        | undefined;
      const own =
        typeof copy === "object" && copy !== null && "categories" in copy
          ? copy.categories
          : undefined;
      if (!defaults || typeof own !== "object" || own === null) {
        return [language, copy];
      }
      const added = categories.filter(
        (category) => defaults[category] !== undefined && !(category in own),
      );
      if (added.length === 0) return [language, copy];
      return [
        language,
        {
          ...copy,
          categories: {
            ...own,
            ...Object.fromEntries(
              added.map((category) => [category, defaults[category]]),
            ),
          },
        },
      ];
    }),
  );
}

/**
 * The configuration as it is delivered: with each player on stand-by whose id
 * none of its services has, at the end (the site's own services come first),
 * its disclosure in the configuration's languages, as many as the limit of
 * services leaves room for, and the default texts of its category where the
 * configuration has none. Anything that is no configuration stays as it is;
 * validating is the build's.
 */
export function withStandbyPlayers<
  T extends { services?: unknown; languages?: unknown; texts?: unknown },
>(config: T, players: readonly ConfigService[]): T {
  if (!Array.isArray(config.services)) return config;
  const services: unknown[] = config.services;
  const languages = Array.isArray(config.languages)
    ? (config.languages as unknown[])
    : undefined;
  const taken = new Set(
    services.map((service) =>
      typeof service === "object" && service !== null && "id" in service
        ? service.id
        : undefined,
    ),
  );
  const room = Math.max(0, CONFIG_LIMITS.services - services.length);
  const added = players
    .filter((player) => !taken.has(player.id))
    .slice(0, room)
    .map((player) => ({
      ...player,
      disclosure: languages
        ? Object.fromEntries(
            Object.entries(player.disclosure).filter(([language]) =>
              languages.includes(language),
            ),
          )
        : player.disclosure,
    }));
  if (added.length === 0) return config;
  return {
    ...config,
    services: [...services, ...added],
    ...(config.texts === undefined
      ? {}
      : {
          texts: withCategoryTexts(
            config.texts,
            added.map((player) => player.category),
          ),
        }),
  };
}
