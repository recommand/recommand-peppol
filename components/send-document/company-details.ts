// When another sending company is chosen, the document form drops what it
// filled in for the previous one and loads two things for the new one: its
// details, and the next number and IBAN to suggest. Until both have answered,
// a document sent from the form could still miss them, so it waits.

export type CompanyDetailsRequest = "company" | "defaults";

export type CompanyDetailsStatus = "failed" | "loaded" | "loading";

/** How far the requests for one sending company have come. */
export type CompanyDetailsLoad = Partial<Record<CompanyDetailsRequest, CompanyDetailsStatus>> & {
  companyId: string;
};

/** Records how far one request has come; a request for another company starts over. */
export const recordCompanyDetails =
  (companyId: string, request: CompanyDetailsRequest, status: CompanyDetailsStatus) =>
  (prev: CompanyDetailsLoad | null): CompanyDetailsLoad => ({
    ...(prev?.companyId === companyId ? prev : {}),
    companyId,
    [request]: status,
  });

/** Loading until both requests for the company have answered; failed when either failed. */
export const companyDetailsStatus = (
  load: CompanyDetailsLoad | null,
  companyId: string
): CompanyDetailsStatus => {
  if (load?.companyId !== companyId) {
    return "loading";
  }

  const statuses = [load.company, load.defaults];
  if (statuses.some((status) => status === undefined || status === "loading")) {
    return "loading";
  }

  return statuses.includes("failed") ? "failed" : "loaded";
};
