// VIES, the European Commission's service that asks a member state whether a VAT
// number is valid. It is free and not cached: a verification asks it once before and
// once after the identity check.

const VIES_ENDPOINT = "https://ec.europa.eu/taxation_customs/vies/rest-api/ms";
const REQUEST_TIMEOUT_MS = 10_000;

/** VIES, or the member state behind it, could not answer. Callers decide whether that blocks them. */
export class ViesUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ViesUnavailableError";
  }
}

export type VatNumberCheck = {
  valid: boolean;
  /** The name the member state registers the number under, when it shares it. */
  name: string | null;
};

type ViesResponse = {
  isValid?: boolean;
  userError?: string;
  name?: string;
};

/**
 * Whether VIES knows a VAT number, such as NL004495445B01, as valid. Throws
 * ViesUnavailableError when it cannot say, for example while the member state's own
 * service is down.
 */
export async function checkVatNumber(
  vatNumber: string,
  { fetch: fetchImpl = fetch }: { fetch?: typeof fetch } = {}
): Promise<VatNumberCheck> {
  const cleaned = vatNumber.replace(/[\s.\-]/g, "").toUpperCase();
  const country = cleaned.slice(0, 2);
  const number = cleaned.slice(2);
  let response: Response;
  try {
    response = await fetchImpl(`${VIES_ENDPOINT}/${encodeURIComponent(country)}/vat/${encodeURIComponent(number)}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    throw new ViesUnavailableError(`VIES could not be reached: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!response.ok) {
    throw new ViesUnavailableError(`VIES answered HTTP ${response.status}`);
  }
  const result = (await response.json()) as ViesResponse;
  // Any other answer, such as MS_UNAVAILABLE or TIMEOUT, says nothing about the number.
  if (result.userError === "VALID" && result.isValid === true) {
    const name = result.name?.trim();
    return { valid: true, name: name && name !== "---" ? name : null };
  }
  if (result.userError === "INVALID" || result.userError === "INVALID_INPUT") {
    return { valid: false, name: null };
  }
  throw new ViesUnavailableError(`VIES could not check the number: ${result.userError ?? "no answer"}`);
}
