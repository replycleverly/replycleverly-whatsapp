-- Public-facing invoice reference.
--
-- `invoices.invoice_number` is a monotonic sequence ("INV-000047"), which
-- publishes our cumulative invoice count to anyone holding two invoices. It
-- stays exactly as it is — it remains the number of record for legal and
-- management use. This migration adds a SECOND, unguessable reference that is
-- what customers actually see (invoice sheet, receipt email, billing history).
--
-- DEPLOY ORDER: this migration lands BEFORE the code that reads the new
-- column. The column carries a DEFAULT, so invoice inserts from the currently
-- deployed (older) code keep working untouched between the two steps.
--
-- Format: RC-XXXX-XXXX-XXXX over a 30-character alphabet with no 0/O, 1/I/L
-- or U, so it survives being read down a phone line or typed off a printout.
-- 12 characters ≈ 58.9 bits: at a million invoices the birthday collision
-- probability is ~1e-6, and the generator re-rolls on collision anyway.

-- 1. Column first, nullable, so the backfill below has somewhere to write.
ALTER TABLE "public"."invoices"
  ADD COLUMN IF NOT EXISTS "public_invoice_number" "text";

COMMENT ON COLUMN "public"."invoices"."public_invoice_number" IS
  'Unguessable customer-facing invoice reference (RC-XXXX-XXXX-XXXX). Shown in the UI and receipt emails; invoice_number remains the internal number of record.';

-- 2. Generator. Fully schema-qualified with an empty search_path so it cannot
--    be captured by the search_path of whatever calls it.
CREATE OR REPLACE FUNCTION "public"."generate_public_invoice_number"()
RETURNS "text"
LANGUAGE "plpgsql"
VOLATILE
SET "search_path" = ''
AS $$
DECLARE
  -- No 0/O, 1/I/L, U: unambiguous read aloud or typed from paper.
  alphabet CONSTANT text := '23456789ABCDEFGHJKMNPQRSTVWXYZ';
  alphabet_len CONSTANT int := length(alphabet);
  raw bytea;
  body text;
  candidate text;
  i int;
  attempt int := 0;
BEGIN
  LOOP
    -- CSPRNG rather than random(): these end up on customer documents, and a
    -- session-seeded PRNG can repeat across parallel workers. (The % below is
    -- very slightly biased -- 256 is not a multiple of 30 -- which costs a
    -- fraction of a bit and is immaterial at any invoice volume we will see.)
    raw := "extensions"."gen_random_bytes"(12);
    body := '';
    FOR i IN 0..11 LOOP
      body := body || substr(alphabet, 1 + (get_byte(raw, i) % alphabet_len), 1);
    END LOOP;
    candidate := 'RC-' || substr(body, 1, 4)
              || '-'  || substr(body, 5, 4)
              || '-'  || substr(body, 9, 4);

    EXIT WHEN NOT EXISTS (
      SELECT 1 FROM "public"."invoices"
       WHERE "public_invoice_number" = candidate
    );

    attempt := attempt + 1;
    IF attempt >= 10 THEN
      RAISE EXCEPTION
        'generate_public_invoice_number: no free value after % attempts', attempt;
    END IF;
  END LOOP;

  RETURN candidate;
END;
$$;

ALTER FUNCTION "public"."generate_public_invoice_number"() OWNER TO "postgres";

-- 3. Uniqueness BEFORE the backfill, so the constraint is live while it runs.
--    Postgres allows many NULLs under a unique index, so the not-yet-filled
--    rows are fine. Not CONCURRENTLY: migrations run inside a transaction, and
--    this table is small.
CREATE UNIQUE INDEX IF NOT EXISTS "invoices_public_invoice_number_key"
  ON "public"."invoices" USING "btree" ("public_invoice_number");

-- 4. Backfill existing rows ONE STATEMENT AT A TIME. A single set-based UPDATE
--    would evaluate the generator against the statement-start snapshot, so its
--    "already taken?" check could not see values assigned earlier in the same
--    statement and two rows could collide.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT "id" FROM "public"."invoices"
     WHERE "public_invoice_number" IS NULL
     ORDER BY "id"
  LOOP
    UPDATE "public"."invoices"
       SET "public_invoice_number" = "public"."generate_public_invoice_number"()
     WHERE "id" = r."id";
  END LOOP;
END;
$$;

-- 5. Only now can the column defend itself.
ALTER TABLE "public"."invoices"
  ALTER COLUMN "public_invoice_number"
  SET DEFAULT "public"."generate_public_invoice_number"();

ALTER TABLE "public"."invoices"
  ALTER COLUMN "public_invoice_number" SET NOT NULL;
