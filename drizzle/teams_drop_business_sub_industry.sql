-- business_sub_industry had prompt-side readers but no writer anywhere (the
-- wizard only ever saved business_industry, and no UI read
-- system_domains.config_json.subIndustries to offer choices), so it was
-- always NULL. business_industry is the single industry field going forward;
-- if sub-industries are ever needed, they will be folded into
-- business_industry rather than a second column.

ALTER TABLE public.teams DROP COLUMN IF EXISTS business_sub_industry;
