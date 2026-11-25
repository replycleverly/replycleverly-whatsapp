-- Trustpilot review sync + replies are now live (lib/reviews/trustpilot.ts).
-- The reply endpoint (POST /v1/private/reviews/{id}/reply) requires the
-- posting business user's id, so the connect dialog gains a third credential
-- field. Mirrors the credentialFields addition in
-- components/customer-reviews/constants.ts. Idempotent: guarded on the field
-- not being present yet.

UPDATE public.integration_providers
SET connect_spec = jsonb_set(
      connect_spec,
      '{credentialFields}',
      (connect_spec->'credentialFields') || '[
        {"key": "businessUserId", "label": "Business user ID (for replies)", "placeholder": "From your Trustpilot business user profile", "required": false, "secret": false}
      ]'::jsonb
    ),
    updated_at = now()
WHERE key = 'review_trustpilot'
  AND jsonb_typeof(connect_spec->'credentialFields') = 'array'
  AND NOT (connect_spec->'credentialFields') @> '[{"key": "businessUserId"}]'::jsonb;
