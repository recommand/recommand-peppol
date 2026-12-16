-- These permissions now guard routes that were open to every member, so every
-- member gets them, as a member who joins later does.
INSERT INTO "user_permissions" ("user_id", "team_id", "permission_id")
SELECT members."user_id", members."team_id", permissions."permission_id"
FROM "team_members" AS members
CROSS JOIN unnest(ARRAY[
  'exchange.companies.delete',
  'exchange.companies.read',
  'exchange.companies.write',
  'exchange.customers.delete',
  'exchange.customers.read',
  'exchange.customers.write',
  'exchange.document_types.delete',
  'exchange.document_types.read',
  'exchange.document_types.write',
  'exchange.documents.delete',
  'exchange.documents.export',
  'exchange.documents.generate',
  'exchange.documents.mark_as_read',
  'exchange.documents.read',
  'exchange.documents.send',
  'exchange.documents.write',
  'exchange.identifiers.delete',
  'exchange.identifiers.migrate',
  'exchange.identifiers.read',
  'exchange.identifiers.write',
  'exchange.integrations.delete',
  'exchange.integrations.read',
  'exchange.integrations.write',
  'exchange.labels.delete',
  'exchange.labels.read',
  'exchange.labels.write',
  'exchange.notification_email_addresses.delete',
  'exchange.notification_email_addresses.read',
  'exchange.notification_email_addresses.write',
  'exchange.reporting.read',
  'exchange.reporting.submit',
  'exchange.reporting.write',
  'exchange.suppliers.delete',
  'exchange.suppliers.read',
  'exchange.suppliers.write',
  'exchange.webhooks.delete',
  'exchange.webhooks.read',
  'exchange.webhooks.write'
]) AS permissions("permission_id")
ON CONFLICT DO NOTHING;--> statement-breakpoint
-- Existing keys get these permissions from their owner, so they keep working as before.
-- Admins hold every team permission without rows, so their keys get them explicitly.
-- Expired keys can't be used any more and get nothing; their expiry is stored in UTC.
-- A key with an exchange permission already was filled before this migration; the
-- core permissions it may have got moments ago don't count. One statement covers
-- both sources, so the owner's rows don't hide the admin's.
WITH "pending_keys" AS (
  SELECT keys."id", keys."team_id", keys."user_id"
  FROM "api_keys" AS keys
  WHERE (keys."expires_at" IS NULL OR keys."expires_at" > now() AT TIME ZONE 'UTC')
  AND NOT EXISTS (
    SELECT FROM "principal_permissions" AS existing
    WHERE existing."principal_type" = 'api_key' AND existing."principal_id" = keys."id" AND existing."team_id" = keys."team_id"
    AND existing."permission_id" LIKE 'exchange.%'
  )
),
"exchange_permissions" AS (
  SELECT unnest(ARRAY[
    'exchange.companies.delete',
    'exchange.companies.read',
    'exchange.companies.write',
    'exchange.customers.delete',
    'exchange.customers.read',
    'exchange.customers.write',
    'exchange.document_types.delete',
    'exchange.document_types.read',
    'exchange.document_types.write',
    'exchange.documents.delete',
    'exchange.documents.export',
    'exchange.documents.generate',
    'exchange.documents.mark_as_read',
    'exchange.documents.read',
    'exchange.documents.send',
    'exchange.documents.write',
    'exchange.identifiers.delete',
    'exchange.identifiers.migrate',
    'exchange.identifiers.read',
    'exchange.identifiers.write',
    'exchange.integrations.delete',
    'exchange.integrations.read',
    'exchange.integrations.write',
    'exchange.labels.delete',
    'exchange.labels.read',
    'exchange.labels.write',
    'exchange.notification_email_addresses.delete',
    'exchange.notification_email_addresses.read',
    'exchange.notification_email_addresses.write',
    'exchange.reporting.read',
    'exchange.reporting.submit',
    'exchange.reporting.write',
    'exchange.suppliers.delete',
    'exchange.suppliers.read',
    'exchange.suppliers.write',
    'exchange.webhooks.delete',
    'exchange.webhooks.read',
    'exchange.webhooks.write'
  ]) AS "permission_id"
)
INSERT INTO "principal_permissions" ("principal_type", "principal_id", "team_id", "permission_id", "granted_by_user_id")
SELECT 'api_key', granted."principal_id", granted."team_id", granted."permission_id", granted."user_id"
FROM (
  SELECT keys."id" AS "principal_id", keys."team_id", keys."user_id", permissions."permission_id"
  FROM "pending_keys" AS keys
  INNER JOIN "user_permissions" AS permissions
  ON permissions."user_id" = keys."user_id" AND permissions."team_id" = keys."team_id"
  WHERE permissions."permission_id" IN (SELECT "permission_id" FROM "exchange_permissions")
  UNION
  SELECT keys."id", keys."team_id", keys."user_id", permissions."permission_id"
  FROM "pending_keys" AS keys
  INNER JOIN "users" ON "users"."id" = keys."user_id"
  CROSS JOIN "exchange_permissions" AS permissions
  WHERE "users"."is_admin" = true
) AS granted
ON CONFLICT DO NOTHING;
