/**
 * The security requirements of an operation that checks no permission but accepts any credential,
 * an app's OAuth access token included. Without it, the operation would only list the document's
 * default `httpBasic` and `jwt`, as if an app couldn't call it.
 */
export const anyCredentialSecurity: Record<string, string[]>[] = [{ httpBasic: [] }, { jwt: [] }, { oauth2: [] }];

/**
 * Marks an operation whose effect can't be undone, as the `x-irreversible`
 * extension: a sent document or a filed report can't be called back, and a
 * deleted resource can't be restored. The HTTP method doesn't tell a client
 * this, since a `POST` can be as harmless as a lookup (verifying a recipient is
 * one), so a client or an agent reads the extension to ask before calling.
 */
export const irreversible = { "x-irreversible": true };

/**
 * Marks an operation as safe to repeat although its method isn't, as the
 * `x-idempotent` extension, so a client generated from the document can
 * retry it.
 */
export const idempotent = { "x-idempotent": true };
