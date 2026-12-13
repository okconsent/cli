/**
 * Google Consent Mode's signals for a visitor's choice: the one rule for the
 * banner's script (the update it sends after a decision) and the check (what
 * Google's tags must have received after „Alle akzeptieren“). No Zod here, so
 * the runtime's bundle may import it.
 */

/** Google Consent Mode v2's signals, in the order every payload lists them. */
export const CONSENT_SIGNALS = [
  "ad_storage",
  "analytics_storage",
  "ad_user_data",
  "ad_personalization",
  "functionality_storage",
  "personalization_storage",
  "security_storage",
] as const;
export type ConsentSignal = (typeof CONSENT_SIGNALS)[number];
export type SignalState = "granted" | "denied";

/**
 * Whether a service needs Google Consent Mode: it has Consent Mode signals
 * (`consentMode`, from its catalog entry, as Google's tags do). The one test
 * for the scan's proposal and for the platform's writes that switch Consent
 * Mode on.
 */
export const needsConsentMode = (service: {
  readonly consentMode?: readonly unknown[] | undefined;
}): boolean => service.consentMode !== undefined;

/** The categories a site maps to the signals they grant (`consentMode.mapping`). */
export type SignalMapping = Readonly<
  Partial<Record<string, readonly ConsentSignal[]>>
>;

/**
 * The signals a choice decides: `granted` when an accepted category maps the
 * signal, else `denied`. A signal that no category maps is left out, so it
 * stays at its default. In the order of `CONSENT_SIGNALS`, whatever the
 * mapping's order.
 */
export function mappedSignals(
  mapping: SignalMapping,
  accepted: Iterable<string>,
): Partial<Record<ConsentSignal, SignalState>> {
  const chosen = new Set(accepted);
  const decided: Partial<Record<ConsentSignal, SignalState>> = {};
  for (const [category, signals] of Object.entries(mapping)) {
    for (const signal of signals ?? []) {
      if (chosen.has(category)) decided[signal] = "granted";
      else decided[signal] ??= "denied";
    }
  }
  const ordered: Partial<Record<ConsentSignal, SignalState>> = {};
  for (const signal of CONSENT_SIGNALS) {
    const state = decided[signal];
    if (state) ordered[signal] = state;
  }
  return ordered;
}

/**
 * Every signal after a choice: its default (`consentMode.defaults`), unless
 * the choice decides it (`mappedSignals`).
 */
export function signalsAfter(
  settings: {
    defaults: Readonly<Record<ConsentSignal, SignalState>>;
    mapping: SignalMapping;
  },
  accepted: Iterable<string>,
): Record<ConsentSignal, SignalState> {
  return {
    ...settings.defaults,
    ...mappedSignals(settings.mapping, accepted),
  };
}
