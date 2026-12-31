CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
ALTER TABLE "peppol_companies" ADD COLUMN "search_text" text;--> statement-breakpoint
CREATE INDEX "peppol_companies_search_text_idx" ON "peppol_companies" USING gin ("search_text" gin_trgm_ops);--> statement-breakpoint
-- What the company search matches, in lower case: the ID, name and city, the
-- VAT and enterprise numbers, and every Peppol identifier as `scheme:value`.
-- The numbers and identifiers are added once more with only their letters and
-- digits, so "BE 0478.221.903" and "0208:0478221903" find them as well.
CREATE OR REPLACE FUNCTION peppol_company_search_text(
  company_id text,
  company_name text,
  company_city text,
  vat_number text,
  enterprise_number text
) RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT lower(concat_ws(' ',
    company_id,
    company_name,
    company_city,
    vat_number,
    regexp_replace(vat_number, '[^a-zA-Z0-9]', '', 'g'),
    enterprise_number,
    regexp_replace(enterprise_number, '[^a-zA-Z0-9]', '', 'g'),
    (
      SELECT string_agg(
        concat_ws(' ',
          identifiers.scheme || ':' || identifiers.identifier,
          regexp_replace(identifiers.scheme || identifiers.identifier, '[^a-zA-Z0-9]', '', 'g'),
          regexp_replace(identifiers.identifier, '[^a-zA-Z0-9]', '', 'g')
        ),
        ' ' ORDER BY identifiers.scheme, identifiers.identifier
      )
      FROM peppol_company_identifiers AS identifiers
      WHERE identifiers.company_id = peppol_company_search_text.company_id
    )
  ))
$$;--> statement-breakpoint
-- Every write to a company rebuilds its search text, in the same transaction.
CREATE OR REPLACE FUNCTION peppol_companies_set_search_text() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.search_text := peppol_company_search_text(NEW.id, NEW.name, NEW.city, NEW.vat_number, NEW.enterprise_number);
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER peppol_companies_search_text
BEFORE INSERT OR UPDATE ON peppol_companies
FOR EACH ROW EXECUTE FUNCTION peppol_companies_set_search_text();--> statement-breakpoint
-- A change to an identifier rebuilds the search text of the company it belongs
-- to, and of the company it moved away from.
CREATE OR REPLACE FUNCTION peppol_company_identifiers_refresh_search_text() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    UPDATE peppol_companies SET search_text = NULL WHERE id = OLD.company_id;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    UPDATE peppol_companies SET search_text = NULL WHERE id = NEW.company_id;
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER peppol_company_identifiers_search_text
AFTER INSERT OR UPDATE OR DELETE ON peppol_company_identifiers
FOR EACH ROW EXECUTE FUNCTION peppol_company_identifiers_refresh_search_text();--> statement-breakpoint
-- The trigger on peppol_companies fills in the existing companies.
UPDATE peppol_companies SET search_text = NULL;
