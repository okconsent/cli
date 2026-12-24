/**
 * Which profile sentence the banner's first layer says, from the services
 * that need consent: the personalised-ads wording only
 * when a Marketing service among them has profiling "yes" or unknown; otherwise
 * the usage-profile wording when another asked service has "yes" or unknown;
 * otherwise no profiles. Applies to every service, catalog ones too. Pure and
 * Zod-free, so the runtime imports this module.
 */
import type { ConfigurableCategory } from "./types";

/** A fact about the services that need consent: `unknown` where a service says nothing. */
export type Fact = "yes" | "no" | "unknown";

/** The facts a configured service can carry. */
export type FactName = "profiling" | "outsideEea" | "furtherPartners";

/** A service as far as a fact reads it. */
export interface FactService {
  facts?: Partial<Record<FactName, Fact | undefined>> | undefined;
}

/** One fact of a service, `unknown` where it says nothing. */
export const factOf = (service: FactService, name: FactName): Fact =>
  service.facts?.[name] ?? "unknown";

/** Whether a fact belongs to services of this category: further advertising partners only for Marketing. */
export const showsFact = (name: FactName, category: string): boolean =>
  name !== "furtherPartners" || category === "marketing";

/** A fact about the services that need consent: `unknown` where some say nothing. */
export type ProfileFact = Fact;

/** What the profile sentence says: `ads` for personalised advertising, `usage` for usage profiles, else `none`. */
export type ProfileKind = "ads" | "usage" | "none";

export interface ProfileAnswer {
  kind: ProfileKind;
  /** `yes` or `unknown` for a sentence, `no` for `none`. */
  fact: ProfileFact;
}

/** A service as far as the profile sentence reads it. */
export interface ProfileService {
  category: ConfigurableCategory | string;
  facts?: { profiling?: ProfileFact | undefined } | undefined;
}

/** One answer for several services: `yes` as soon as one says so, `no` only when every says so, otherwise `unknown`. */
export function combineProfileFacts(
  facts: readonly ProfileFact[],
): ProfileFact {
  if (facts.includes("yes")) return "yes";
  return facts.every((fact) => fact === "no") ? "no" : "unknown";
}

/** The services a profile sentence of this kind reads: Marketing for `ads`, the others for `usage`, none for `none`. */
export function profileServicesOf<Service extends ProfileService>(
  services: readonly Service[],
  kind: ProfileKind,
): Service[] {
  if (kind === "ads") {
    return services.filter((service) => service.category === "marketing");
  }
  if (kind === "usage") {
    return services.filter((service) => service.category !== "marketing");
  }
  return [];
}

/**
 * The profile sentence's kind and fact for the services that need consent
 * (`services`, already filtered): the ads wording only for Marketing, else
 * the usage-profile wording for any other category; `none` when no service
 * says yes or leaves it unknown.
 */
export function profileAnswerOf(
  services: readonly ProfileService[],
): ProfileAnswer {
  const marketing = profileServicesOf(services, "ads");
  const ads = combineProfileFacts(
    marketing.map((service) => factOf(service, "profiling")),
  );
  if (marketing.length > 0 && ads !== "no") return { kind: "ads", fact: ads };
  const others = profileServicesOf(services, "usage");
  const usage = combineProfileFacts(
    others.map((service) => factOf(service, "profiling")),
  );
  if (others.length > 0 && usage !== "no") {
    return { kind: "usage", fact: usage };
  }
  return { kind: "none", fact: "no" };
}
