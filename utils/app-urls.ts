/** An address in the app, as the links in emails and in AI assistants' answers lead to. */
export const appUrl = (path: string) => `${(process.env.BASE_URL ?? "https://app.recommand.eu").replace(/\/$/, "")}${path}`;

/** The app's page for a document. It opens in the team the user has selected in the app, so that has to be the document's. */
export const appDocumentUrl = (documentId: string) => appUrl(`/documents/${documentId}`);
