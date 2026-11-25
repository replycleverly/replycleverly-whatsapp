-- Data-driven plan features: seed the plan_permissions codes that used to live
-- only in the static matrix in lib/plans/entitlements.ts.
--
-- The dashboard resolved 21 feature entitlements from that hard-coded matrix
-- because plan_permissions had no code for them. The matrix is gone; every
-- entitlement now comes from plan_permissions + plan_permissions_assignment, so
-- the admin panel can switch each one per plan.
--
-- Values are copied from the matrix as it stood, so nothing changes for any
-- customer. `default_value` is the free-plan value, which is what a plan with
-- no assignment row (e.g. a per-tenant enterprise plan id) used to get from the
-- matrix' unknown-plan fallback. Explicit rows are written for the five
-- standard plans so each shows up in the admin panel.
--
-- plan_permissions_assignment has no unique key on (plan_id, permission_code),
-- so ON CONFLICT cannot dedupe the assignments: insert only where no row
-- exists. Existing rows (and existing plan_permissions codes) are left alone.
--
-- Deploy ordering: apply BEFORE the dashboard build that removes the static
-- matrix. A code missing from this table resolves to "off" for every plan.

CREATE TEMP TABLE _plan_feature_seed (
  code text PRIMARY KEY,
  label text NOT NULL,
  description text NOT NULL,
  min_rank int NOT NULL
);

INSERT INTO _plan_feature_seed (code, label, description, min_rank) VALUES
    ('phone_sip_enabled',                'Phone / SIP',               'Phone / SIP calling.',                          1),
    ('kb_auto_learning_enabled',         'KB Auto-learning',          'Knowledge-base auto-learning.',                 1),
    ('smart_tagging_enabled',            'Smart Tagging',             'Automatic conversation tagging.',               1),
    ('live_view_enabled',                'Live View',                 'Live view of active conversations.',            0),
    ('conversation_reports_enabled',     'Conversation Reports',      'Conversation analytics reports.',               1),
    ('inbox_reports_enabled',            'Inbox Reports',             'Inbox analytics reports.',                      1),
    ('label_reports_enabled',            'Label Reports',             'Label analytics reports.',                      1),
    ('csat_reports_enabled',             'CSAT Reports',              'Customer satisfaction (CSAT) reports.',         0),
    ('message_feedback_reports_enabled', 'Message Feedback Reports',  'Per-message AI reply feedback reports.',        0),
    ('csat_review_notes_enabled',        'CSAT Review Notes',         'Notes on CSAT reviews.',                        2),
    ('download_reports_enabled',         'Download Reports',          'Export reports to a file.',                     2),
    ('human_takeover_enabled',           'Human Takeover',            'Let an agent take over from the AI.',           0),
    ('contact_details_enabled',          'Contact Details',           'Contact detail pages.',                         0),
    ('download_contacts_enabled',        'Download Contacts',         'Export contacts to a file.',                    1),
    ('conversation_history_enabled',     'Conversation History',      'Full conversation history.',                    1),
    ('smart_search_enabled',             'Smart Search',              'Semantic search across conversations.',         1),
    ('sms_campaign_enabled',             'SMS Campaigns',             'SMS marketing campaigns.',                      1),
    ('whatsapp_campaign_enabled',        'WhatsApp Campaigns',        'WhatsApp marketing campaigns.',                 1),
    ('email_support_enabled',            'Email Support',             'Email support from ReplyCleverly.',             1),
    ('chat_support_enabled',             'Chat Support',              'Chat support from ReplyCleverly.',              2),
    ('priority_support_enabled',         'Priority Support',          'Priority support from ReplyCleverly.',          3);

INSERT INTO public.plan_permissions
  (permission_code, default_value, description, data_type, is_active, label)
SELECT code,
       CASE WHEN min_rank = 0 THEN 'true' ELSE 'false' END,
       description, 'boolean', true, label
FROM _plan_feature_seed
ON CONFLICT DO NOTHING;

INSERT INTO public.plan_permissions_assignment
  (id, plan_id, permission_code, is_active, limit_value)
SELECT gen_random_uuid(),
       p.plan_id,
       f.code,
       true,
       CASE WHEN p.rank >= f.min_rank THEN 'true' ELSE 'false' END
FROM (VALUES ('free', 0), ('starter', 1), ('growth', 2), ('scale', 3), ('enterprise', 4))
       AS p(plan_id, rank)
CROSS JOIN _plan_feature_seed f
WHERE EXISTS (SELECT 1 FROM public.pricing_plans pp WHERE pp.id = p.plan_id)
  AND NOT EXISTS (
    SELECT 1
    FROM public.plan_permissions_assignment a
    WHERE a.plan_id = p.plan_id AND a.permission_code = f.code
  );

DROP TABLE _plan_feature_seed;
