# `affiliate` schema reference

The affiliate/referral marketing program. Lives in the **same database** as the
dashboard but in its own `affiliate` schema, owned by the `affiliate_app` role,
and managed by a **separate Prisma codebase** (hence the PascalCase tables and
camelCase columns — nothing else in this database is named that way).

11 tables · 118 columns · 8 enums.

> **Dev/staging only.** As of 2026-08-21 this schema is NOT carried into
> production: neither it nor the `affiliate_app` role is in the baseline
> migration, and
> `supabase/migrations/20260822000000_affiliate_users.sql` rebuilds just ONE of
> these 11 tables inside `public`:
> `"User"` → `public.affiliate_users` (snake_case, UUIDv7 key, `timestamptz`,
> `citext` email). The other ten are not created; this document is the reference
> for rebuilding any of them in `public` when the feature calls for it — retype
> `text` cuids to `uuid`, naive timestamps to `timestamptz`, and
> `double precision` money to `numeric`.

`affiliate_app` has full DML on these 11 tables and **no access to any `public`
table** — verified: it cannot read `user_profile`, `organizations`,
`conversations` or `invoices`.

---

## Enums

| Enum | Values |
|---|---|
| `AffiliateStatus` | `ACTIVE` · `SUSPENDED` · `DISABLED` · `DELETED` |
| `ApplicationStatus` | `PENDING` · `APPROVED` · `REJECTED` |
| `BillingType` | `MONTHLY` · `ANNUAL` · `BOTH` |
| `CodeType` | `AFFILIATE` · `CAMPAIGN` |
| `CommissionStatus` | `ACTIVE` · `EXPIRED` · `CANCELLED` |
| `PayoutStatus` | `PENDING` · `APPROVED` · `PAID` |
| `ReferralStatus` | `TRIAL` · `ACTIVE` · `CANCELLED` · `EXPIRED` |
| `UserRole` | `AFFILIATE` · `ADMIN` |

`CodeType` is declared but not referenced by any column.

---

## Relationships

```
AffiliateApplication ──1:1──> User ──1:1──> Affiliate
                                 │              │
                              Session        ├──> PromoCode
                                             ├──> CampaignCode
                                             ├──> Payout ──> PayoutItem
                                             └──> Referral
                                                     ├──> Commission
                                                     ├──> UpgradeHistory
                                                     └──> PayoutItem
```

Flow: someone applies (`AffiliateApplication`) → on approval a login `User` and
an `Affiliate` profile are created → the affiliate gets a `PromoCode` (and may be
attached to a `CampaignCode`) → signups become `Referral` rows → each billed month
produces a `Commission` → commissions are batched into a `Payout` made of
`PayoutItem` rows.

---

## Tables

### `User` — affiliate portal login (11 cols)
Own auth, separate from Supabase `auth.users`.

| Column | Type | Null | Default |
|---|---|---|---|
| `id` | text | NO | — (PK) |
| `email` | text | NO | — (unique) |
| `password` | text | NO | — |
| `firstName` | text | YES | — |
| `lastName` | text | YES | — |
| `isActive` | boolean | NO | `true` |
| `mustResetPassword` | boolean | NO | `true` |
| `role` | `UserRole` | NO | `AFFILIATE` |
| `applicationId` | text | YES | → `AffiliateApplication.id` (unique) |
| `createdAt` | timestamp | NO | `CURRENT_TIMESTAMP` |
| `updatedAt` | timestamp | NO | — |

### `Session` — portal sessions (4 cols)

| Column | Type | Null | Default |
|---|---|---|---|
| `id` | text | NO | — (PK) |
| `sessionToken` | text | NO | — (unique) |
| `userId` | text | NO | → `User.id` |
| `expires` | timestamp | NO | — |

### `AffiliateApplication` — signup requests (18 cols)

| Column | Type | Null | Default |
|---|---|---|---|
| `id` | text | NO | — (PK) |
| `firstName` | text | NO | — |
| `lastName` | text | NO | — |
| `email` | text | NO | — (unique) |
| `company` | text | YES | — |
| `phone` | text | NO | — |
| `country` | text | NO | — |
| `profession` | text | NO | — |
| `socialLink` | text | YES | — |
| `source` | text | YES | — |
| `agreed` | boolean | NO | `false` |
| `status` | `ApplicationStatus` | NO | `PENDING` |
| `rejectedAt` | timestamp | YES | — |
| `rejectedBy` | text | YES | — |
| `approvedAt` | timestamp | YES | — |
| `approvedBy` | text | YES | — |
| `createdAt` | timestamp | NO | `CURRENT_TIMESTAMP` |
| `updatedAt` | timestamp | NO | — |

### `Affiliate` — approved affiliate profile (15 cols)

| Column | Type | Null | Default |
|---|---|---|---|
| `id` | text | NO | — (PK) |
| `userId` | text | NO | → `User.id` (unique) |
| `firstName` | text | NO | — |
| `lastName` | text | NO | — |
| `email` | text | NO | — (unique) |
| `company` | text | YES | — |
| `country` | text | NO | — |
| `commissionRate` | double precision | NO | `20` |
| `discountRate` | double precision | NO | `10` |
| `status` | `AffiliateStatus` | NO | `ACTIVE` |
| `referralCode` | text | NO | — (unique) |
| `referralLink` | text | NO | — |
| `paypalEmail` | text | YES | — |
| `createdAt` | timestamp | NO | `CURRENT_TIMESTAMP` |
| `updatedAt` | timestamp | NO | — |

### `PromoCode` — per-affiliate discount code (7 cols)

| Column | Type | Null | Default |
|---|---|---|---|
| `id` | text | NO | — (PK) |
| `code` | text | NO | — (unique) |
| `affiliateId` | text | NO | → `Affiliate.id` |
| `isActive` | boolean | NO | `true` |
| `usageCount` | integer | NO | `0` |
| `createdAt` | timestamp | NO | `CURRENT_TIMESTAMP` |
| `updatedAt` | timestamp | NO | — |

### `CampaignCode` — marketing campaign code (16 cols)
Optionally tied to an affiliate; carries its own commission terms.

| Column | Type | Null | Default |
|---|---|---|---|
| `id` | text | NO | — (PK) |
| `name` | text | NO | — |
| `code` | text | NO | — (unique) |
| `discountPercent` | double precision | NO | — |
| `startDate` | timestamp | NO | — |
| `endDate` | timestamp | YES | — |
| `usageLimit` | integer | YES | — |
| `usageCount` | integer | NO | `0` |
| `applicablePlans` | text[] | YES | — |
| `billingType` | `BillingType` | NO | `BOTH` |
| `commissionRate` | double precision | NO | `20` |
| `commissionDurationMonths` | integer | NO | `12` |
| `affiliateId` | text | YES | → `Affiliate.id` |
| `isActive` | boolean | NO | `true` |
| `createdAt` | timestamp | NO | `CURRENT_TIMESTAMP` |
| `updatedAt` | timestamp | NO | — |

### `Referral` — a referred customer (15 cols)

| Column | Type | Null | Default |
|---|---|---|---|
| `id` | text | NO | — (PK) |
| `affiliateId` | text | NO | → `Affiliate.id` |
| `promoCodeId` | text | YES | → `PromoCode.id` |
| `campaignCodeId` | text | YES | → `CampaignCode.id` |
| `customerIdentifier` | text | NO | — |
| `plan` | text | NO | — |
| `billingCycle` | text | NO | — |
| `status` | `ReferralStatus` | NO | `TRIAL` |
| `commissionStatus` | `CommissionStatus` | NO | `ACTIVE` |
| `commissionRate` | double precision | NO | — |
| `commissionStartDate` | timestamp | NO | `CURRENT_TIMESTAMP` |
| `commissionExpiry` | timestamp | NO | — |
| `cancelledAt` | timestamp | YES | — |
| `createdAt` | timestamp | NO | `CURRENT_TIMESTAMP` |
| `updatedAt` | timestamp | NO | — |

`customerIdentifier` is a plain text field — there is **no foreign key** to
`public.organizations` or `public.user_profile`. The two systems are joined only
by convention, which is what keeps `affiliate_app` isolated from customer data.

### `Commission` — one earned amount per referral per month (9 cols)

| Column | Type | Null | Default |
|---|---|---|---|
| `id` | text | NO | — (PK) |
| `referralId` | text | NO | → `Referral.id` |
| `amount` | double precision | NO | — |
| `month` | integer | NO | — |
| `year` | integer | NO | — |
| `isPaid` | boolean | NO | `false` |
| `paidAt` | timestamp | YES | — |
| `createdAt` | timestamp | NO | `CURRENT_TIMESTAMP` |
| `updatedAt` | timestamp | NO | — |

### `Payout` — a payment run to one affiliate (9 cols)

| Column | Type | Null | Default |
|---|---|---|---|
| `id` | text | NO | — (PK) |
| `affiliateId` | text | NO | → `Affiliate.id` |
| `amount` | double precision | NO | — |
| `status` | `PayoutStatus` | NO | `PENDING` |
| `notes` | text | YES | — |
| `approvedAt` | timestamp | YES | — |
| `paidAt` | timestamp | YES | — |
| `createdAt` | timestamp | NO | `CURRENT_TIMESTAMP` |
| `updatedAt` | timestamp | NO | — |

### `PayoutItem` — payout line item (5 cols)

| Column | Type | Null | Default |
|---|---|---|---|
| `id` | text | NO | — (PK) |
| `payoutId` | text | NO | → `Payout.id` |
| `referralId` | text | NO | → `Referral.id` |
| `amount` | double precision | NO | — |
| `createdAt` | timestamp | NO | `CURRENT_TIMESTAMP` |

### `UpgradeHistory` — plan change audit (9 cols)

| Column | Type | Null | Default |
|---|---|---|---|
| `id` | text | NO | — (PK) |
| `referralId` | text | NO | → `Referral.id` |
| `oldPlan` | text | NO | — |
| `newPlan` | text | NO | — |
| `oldCommissionRate` | double precision | NO | — |
| `newCommissionRate` | double precision | NO | — |
| `upgradeDate` | timestamp | NO | `CURRENT_TIMESTAMP` |
| `effectiveFrom` | timestamp | NO | — |
| `createdAt` | timestamp | NO | `CURRENT_TIMESTAMP` |

---

## Observations

- **No RLS** on any of the 11 tables (the dashboard's `public` tables all have it
  enabled). Safe here only because access is via the dedicated `affiliate_app`
  role rather than a public API key.
- **No indexes on foreign keys.** Every index in the schema is a primary key or a
  unique constraint — there are no plain indexes at all. `Commission.referralId`,
  `Referral.affiliateId`, `PayoutItem.payoutId` etc. will sequential-scan as the
  tables grow.
- **`timestamp without time zone` throughout**, whereas the dashboard uses
  `timestamptz`. Payout and commission dates are therefore timezone-ambiguous.
- All money is `double precision` (floating point), not `numeric`. Rounding drift
  is possible in commission and payout totals.
- Dev/staging data is demo data — all 88 commissions sit at exact midnight across
  8 dates, 2 dated in the future, and 6 of 7 users have test emails. Production
  starts empty.
