# Backend setup

## 1. Configure environment variables

Copy `.env.example` to `.env.local` for local client work:

```bash
cp .env.example .env.local
```

On Windows Command Prompt, use:

```cmd
copy .env.example .env.local
```

Values beginning with `EXPO_PUBLIC_` are embedded in the client bundle and must contain only public client values.

| Variable | Where it belongs | Purpose |
| --- | --- | --- |
| `EXPO_PUBLIC_SUPABASE_URL` | Client | Supabase project URL. |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | Client | Public Supabase anon key for auth. |
| `EXPO_PUBLIC_API_URL` | Client build | Absolute HTTPS origin of deployed API routes. |
| `EXPO_PUBLIC_SENTRY_DSN` | Client build | Optional public Sentry DSN. Crash reporting stays off when this is empty. |
| `EXPO_PUBLIC_POSTHOG_API_KEY` | Client build | Optional public PostHog project API key. Product analytics stays off when this is empty. |
| `EXPO_PUBLIC_POSTHOG_HOST` | Client build | Optional PostHog API host. Defaults to `https://us.i.posthog.com`. |
| `EXPO_PUBLIC_POSTHOG_ENABLE_DEV` | Client local | Set to `1` to send analytics from development builds. Production ignores this. |
| `SUPABASE_URL` | API server / seed terminal | Supabase project URL. |
| `SUPABASE_SERVICE_ROLE_KEY` | API server / seed terminal | Elevated server and seed access. |
| `OPENAI_API_KEY` | API server | Username, profile bio, spot, and comment moderation, and a safety filter on Help & Support submissions. |
| `RESEND_API_KEY` | API server | Optional email when a spot reaches two unique removal requests, and for Help & Support notifications. |
| `RESEND_FROM_EMAIL` | API server | From address for moderation and Help & Support emails. |
| `MODERATION_NOTIFY_EMAIL` | API server | Inbox that receives spot review emails and Help & Support submissions. |
| `PUSH_DISPATCH_SECRET` | API server | Shared secret for the Supabase Database Webhook that calls `POST /api/push/dispatch`. |

Never place `SUPABASE_SERVICE_ROLE_KEY`, `OPENAI_API_KEY`, `RESEND_API_KEY`, `MODERATION_NOTIFY_EMAIL`, `PUSH_DISPATCH_SECRET`, `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, or `SENTRY_PROJECT` in `.env.local` for a client build, an `EXPO_PUBLIC_*` value, or source control. `EXPO_PUBLIC_SENTRY_DSN` and `EXPO_PUBLIC_POSTHOG_API_KEY` are public client values and may live in the app build.

## 2. Create the Supabase data layer

Create a Supabase project, enable the required auth providers, and configure native redirect URLs for the `skateu` scheme:

```text
skateu://auth/callback
skateu://auth/reset-password
```

The repository includes `supabase/schools_setup.sql` for `public.schools`. Run it before applying the remaining scripts or seeding data.

In the Supabase SQL Editor, run the idempotent scripts in this order:

1. `supabase/schools_setup.sql`
2. `supabase/profiles_setup.sql`
3. `supabase/avatars_setup.sql`
4. `supabase/profile_legal_acceptance_setup.sql`
5. `supabase/profile_legal_private_setup.sql`
6. `supabase/spots_setup.sql`
7. `supabase/spots_creator_link.sql`
8. `supabase/spot_likes_setup.sql`
9. `supabase/spot_comments_setup.sql`
10. `supabase/spots_count_trigger.sql`
11. `supabase/user_xp_setup.sql`
12. `supabase/account_deletion_proofs_setup.sql`
13. `supabase/spot_removal_requests_setup.sql`
14. `supabase/user_feedback_setup.sql`
15. `supabase/user_blocks_setup.sql`
16. `supabase/user_follows_setup.sql`
17. `supabase/comment_reports_setup.sql`
18. `supabase/school_search_setup.sql`
19. `supabase/nearest_school_setup.sql`
20. `supabase/user_notifications_setup.sql`
21. `supabase/push_notifications_setup.sql`

Draft Terms of Use, Privacy Policy, and Community Guidelines live in `docs/`. They are product policies for later lawyer review, not legal advice.

Create a Storage bucket named `spot-images` with public read enabled. Image upload and deletion are performed by server routes with the service-role key; public read only serves the rendered image URLs. New uploads are sanitized on the server to remove extra image-file metadata before they are stored.

Create a Storage bucket named `avatars` with public read enabled. Profile photos are uploaded only by `/api/profile-avatar` with the service-role key after AI review. Store objects at `avatars/{userId}/{id}.{ext}`. Do not allow client-side uploads.

Create a private Storage bucket named `feedback-attachments` (public read off). Help & Support screenshots are uploaded only by `/api/user-feedback` with the service-role key.

After `spot_removal_requests_setup.sql` is applied, review spots that need a decision with:

```sql
select * from public.spots_needing_review;
```

After `user_feedback_setup.sql` is applied, review incoming Help & Support messages with:

```sql
select * from public.user_feedback order by created_at desc;
```

After `comment_reports_setup.sql` is applied, review reported comments with:

```sql
select * from public.comment_reports order by created_at desc;
```

Keep and remove snippets are documented at the top of the removal SQL file. If `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, and `MODERATION_NOTIFY_EMAIL` are set on the API server, crossing two unique removal requests also sends one email, and each Help & Support submission sends a notification to the same inbox.

Apply every file in `supabase/migrations/` on the production project as well, including `20260914120000_fix_spot_delete_xp_and_user_blocks.sql`. That migration lets owners delete live spots after XP shipped, and creates `user_blocks` if it was never applied from the setup script.

## Push notifications

Apply `push_notifications_setup.sql` after `user_notifications_setup.sql`. It adds Expo push tokens, saved-school rows, profile preference columns, and extra inbox types (saved-school spots, liked-spot comments, and owner spot status).

Create a Supabase Database Webhook on `public.user_notifications` for INSERT that `POST`s to your API origin:

```text
https://YOUR_API_ORIGIN/api/push/dispatch
```

Send header `x-push-dispatch-secret` with the same value as `PUSH_DISPATCH_SECRET` on the API server. The webhook body can be the default Supabase payload (`record.id`) or `{ "id": "<notification uuid>" }`.

Push delivery requires a **native** build (`npx expo run:ios`, `npx expo run:android`, or EAS). Configure APNs and FCM credentials for `app.skateu.mobile` in the EAS dashboard (`eas credentials`). Expo Go will not receive these pushes for a custom-dev-client app.

Users enable alerts in Settings → Notifications. The OS permission prompt runs only when they turn push on, not at launch.

## 3. Generate and seed schools

School search includes US `k12_public` / `k12_private` / `higher_ed` plus non-US `higher_ed`. Do not remove K-12 schools. Apply `supabase/migrations/20261219120000_schools_country.sql` and `20261219121000_search_schools_country.sql` (or re-run `schools_setup.sql` + `school_search_setup.sql`) before seeding international rows.

### US schools (NCES / IPEDS)

```bash
python scripts/build_all_us_schools_csv.py --download
```

The output must contain `name,city,state,latitude,longitude,type`. Country defaults to `US` when omitted. Run the seed with server credentials available only in the current terminal. In Windows Command Prompt:

```cmd
set "SUPABASE_URL=https://your-project.supabase.co"
set "SUPABASE_SERVICE_ROLE_KEY=your-service-role-key"
npm run seed:schools -- --csv all_us_schools.csv
```

### Worldwide higher ed (non-US, Wikidata)

Keep existing US school IDs. Build and seed an additive CSV of universities/colleges outside the US:

```bash
python scripts/build_world_higher_ed_csv.py
npm run seed:schools -- --csv world_higher_ed_schools.csv
```

Smoke-test a few countries first with `--countries CA,GB,JP` or `--max-countries 5`. That CSV includes `country` (ISO 3166-1 alpha-2) and `external_key` (`wikidata:Q…`) so re-seeds skip duplicates without wiping `numspots`.

The seeder batches 1,000 rows by default. Use `--batch-size 1` through `5000` only when needed, for example `npm run seed:schools -- --batch-size 500`.

## 3b. Import OSM skateparks (after global schools)

Apply these migrations first (SQL Editor or CLI):

1. `supabase/migrations/20261219150000_skatepark_import_xp.sql` — `spots.kind` / `source` / `external_id` + contribution XP  
2. `supabase/migrations/20261219160000_fast_osm_skatepark_import.sql` — fast `import_osm_skateparks` RPC (required before seeding at scale)

Skatepark pins are imported from OpenStreetMap (`leisure=skatepark`, plus `leisure=pitch|sports_centre` + `sport=skateboard`). Attribution: **© OpenStreetMap contributors** ([ODbL](https://www.openstreetmap.org/copyright)).

```bash
# Fetch (full world takes ~5–10 minutes)
python3 scripts/fetch_osm_skateparks.py --output osm_skateparks.csv

# From repo root, with root .env.local loaded:
export SUPABASE_URL="…"
export SUPABASE_SERVICE_ROLE_KEY="…"
npm run seed:skateparks -- --csv osm_skateparks.csv --dry-run
npm run seed:skateparks -- --csv osm_skateparks.csv
```

The seeder calls `import_osm_skateparks` and skips existing `(source, external_id)` so re-runs do not wipe user-contributed photos. Each park gets `kind=skatepark`, empty images, null creator, and the geographically nearest school. Contribution XP: first approved photo +10 (max 3/UTC day); skatepark comments ≥20 chars +2 once per user per park.

## 4. Verify safely

Confirm that school search returns records, new spots receive a creator profile, image URLs load from `spot-images`, profile photos load from `avatars`, likes update `spots.likes_count`, comments update `spots.comments_count`, `select * from public.spots_needing_review` runs without error, and `select * from public.user_feedback` runs without error. Use a non-production project for the first seed run; the current seeder inserts records and does not provide a rollback command.

Apply `profile_legal_acceptance_setup.sql` and `profile_legal_private_setup.sql` on production before shipping the app that reads `profile_legal`. After the private-table script, clients cannot select legal timestamps from `profiles`.

## 5. Under-13 and parent requests

If a parent or user says an account belongs to someone under 13, delete the account with the existing admin deletion path. Do not keep a volunteered date of birth in tickets or mailboxes. Keep only what is needed to complete the request, then remove it.
