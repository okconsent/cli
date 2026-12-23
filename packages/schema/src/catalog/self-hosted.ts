/**
 * Which of a catalog entry's two descriptions a service stands for: the
 * entry's own (the vendor's service), or its self-hosted variant (`selfHosted`:
 * the same software on a server of the operator's own). No Zod and no I/O
 * here: callers pass the entry and the configured service.
 */
import { providerIsSelfHostedPlaceholder } from "../config/placeholders";

/** What an entry with a variant has: its provider, and the variant's. */
interface WithVariant {
  provider: { name: string };
  selfHosted?:
    | {
        provider: { name: string };
        hostedServiceName?: string | undefined;
        byDefault?: true | undefined;
        formerDisclosure?: unknown;
      }
    | undefined;
}

/**
 * The entry as its self-hosted variant describes it: the variant's provider,
 * texts and facts in place of the entry's, everything else (recognition,
 * holding, the legal-basis hint) the entry's own. The entry itself where it
 * has no variant.
 */
export function asSelfHosted<E extends WithVariant>(entry: E): E {
  if (!entry.selfHosted) return entry;
  // The variant's provider, texts, former texts and facts have the entry's own
  // types (`selfHostedSchema`); the vendor's hosted service's name and when a
  // proposal gives the variant are no fields of it.
  const {
    hostedServiceName: _,
    byDefault: _byDefault,
    formerDisclosure: _former,
    ...variant
  } = entry.selfHosted;
  const { formerDisclosure: _entryFormer, ...rest } = entry as E & {
    formerDisclosure?: unknown;
  };
  return {
    ...rest,
    ...variant,
    ...(entry.selfHosted.formerDisclosure !== undefined && {
      formerDisclosure: entry.selfHosted.formerDisclosure,
    }),
  } as E;
}

/**
 * The description a catalog entry enters a configuration with where no scan
 * tells whether the vendor serves it (a service added from the catalog by
 * hand or by an agent, or one a check found missing): its self-hosted variant
 * where that is the default (`selfHosted.byDefault`, Matomo, which runs on the
 * operator's server far more often than at the vendor), else the entry's own.
 * The variant names a placeholder in place of a company, so the owner is asked
 * whether it runs on their own server.
 */
export function entryWithoutScan<E extends WithVariant>(entry: E): E {
  return entry.selfHosted?.byDefault ? asSelfHosted(entry) : entry;
}

/**
 * A company name as it is compared: Unicode-normalised, without the spaces
 * around it, in lower case without regard to locale, and with its diacritics
 * folded, so "Plausible Insights OU" names the same company as
 * "Plausible Insights OÜ".
 */
const comparable = (name: string): string =>
  name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .normalize("NFC")
    .trim()
    .toLowerCase();

/**
 * The entry a configured service of it stands for. Only a service that names
 * the entry's own provider (`comparable`) is the vendor's service and keeps
 * the entry's provider, texts and facts. One with the variant's placeholder,
 * or with the operator the owner named in its place, runs on the operator's
 * server and takes the variant's: the operator receives the data. An entry
 * without a variant is itself, whatever the service names.
 */
export function entryForService<E extends WithVariant>(
  entry: E,
  service: { provider: { name: string } },
): E {
  return entry.selfHosted &&
    comparable(service.provider.name) !== comparable(entry.provider.name)
    ? asSelfHosted(entry)
    : entry;
}

/**
 * Whether a configured catalog service runs on the site owner's own server:
 * the description it stands for (`entryForService`) names the catalog's
 * placeholder for the operator of a self-hosted instance as its provider
 * (`providerIsSelfHostedPlaceholder`). That is Umami, whose entry only ever
 * runs there, and Plausible or Matomo while the service names that
 * placeholder or the operator the owner named in its place; never the
 * vendor's hosted service (Plausible Cloud). The owner then receives the
 * data: the banner links the site's own privacy policy for it
 * (`withCatalogFacts`), the legal texts say that the operator runs it, and
 * what it says about the data leaving the EEA is the owner's to answer. The
 * one rule for the API, the worker, the legal texts and the editor.
 */
export function onOwnServer<E extends WithVariant>(
  entry: E,
  service: { provider: { name: string } },
): boolean {
  return providerIsSelfHostedPlaceholder(entryForService(entry, service));
}
