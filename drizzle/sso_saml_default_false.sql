-- sso_saml_enabled defaulted to 'true', which made every plan WITHOUT an
-- explicit plan_permissions_assignment row (free/starter/growth) resolve SSO
-- as enabled (fetchPermissionGates falls back to default_value). SSO is a
-- Scale+ entitlement — the default must be locked.

update plan_permissions
set default_value = 'false'
where permission_code = 'sso_saml_enabled';
