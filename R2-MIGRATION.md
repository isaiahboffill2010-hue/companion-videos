# Private R2 migration

The Vercel dashboard is reachable. The Blob upload probe returned HTTP 403, code `store_suspended`, and message `Store is suspended`. This response confirms suspension. The team's Vercel Usage dashboard or suspension notification is needed to identify the metered limit and reset date. The API response names neither.

## Account setup

1. In Cloudflare, enable R2 if it is already approved for the account. Cloudflare may require billing setup and can charge for usage above the Standard allowance. Confirm those terms before activation.
2. Create a dedicated **Standard** bucket, for example `companion-studio-private`, with default jurisdiction. Keep both the public development URL and custom public domains disabled.
3. Under **R2 → Manage R2 API Tokens**, create an **Object Read & Write** token scoped only to this bucket. Copy the R2 S3 credential pair and Cloudflare Account ID.
4. Add these values as **server-only Production environment variables** in the existing Vercel project. Enter secrets in Vercel rather than copying them to chat. Retain the existing Neon, dashboard auth, Post for Me, worker auth and Blob variables during the backfill.

| Variable | Value |
| --- | --- |
| `R2_ACCOUNT_ID` | Cloudflare account ID, 32 hexadecimal characters |
| `R2_BUCKET` | Private Standard bucket name |
| `R2_ACCESS_KEY_ID` | Access Key ID from the bucket-scoped R2 token |
| `R2_SECRET_ACCESS_KEY` | Secret Access Key from that token |
| `STUDIO_MEDIA_STORE` | `r2` to direct new uploads to R2 |

The Windows worker uses the existing shared `.env.local` and its `DASHBOARD_ORIGIN` and `STUDIO_SYNC_TOKEN`. It receives short-lived conditional upload URLs and never needs the long-lived R2 keys. Optionally add `STUDIO_R2_MONITOR=1` locally to save one daily size and object-count snapshot in `Studio/state/r2-usage.json`. This is a point-in-time bucket subtotal and is distinct from Cloudflare's account-wide billable usage. Check Cloudflare's usage dashboard for GB-months and request counts.

Overview shows stored bytes, reserved bytes, a 7 GB warning and the 8 GB upload ceiling (decimal GB). Neon reserves the MP4 and thumbnail together before issuing the first write ticket. Reservations follow the content-addressed asset and persist across interrupted or delayed uploads. Finished exports that cannot get a ticket remain in the local queue. Existing objects are never automatically removed. This conservative app limit covers the dedicated bucket and outstanding Studio reservations. Avoid writing to the dedicated bucket outside Studio, because independently issued writes cannot take part in the reservation transaction.

Monthly UTC counters cover Studio List and authorized Put operations (Class A) and Head/Get attempts (Class B). Signed PUTs are counted when authorized, including unused tickets. These are Studio-side monitoring counts that start with this deployment. Cloudflare Metrics is the source of truth for actual account-wide billed operations.

## Cutover and verification

Deploy this revision to the existing Vercel project with the variables configured. Then run these commands from the dashboard repository on Windows.

```powershell
$studio = (Resolve-Path '../Companion-Marketing/Studio').Path
$envFile = Join-Path $studio '../Creative-Director/.env.local'
$backups = (Resolve-Path (Join-Path $studio '..')).Path
node --env-file="$envFile" scripts/migrate-r2.mjs --usage
node --env-file="$envFile" scripts/migrate-r2.mjs $backups
node --env-file="$envFile" scripts/migrate-r2.mjs --apply $backups
./scripts/sync.ps1 -Studio $studio
```

The dry run matches local backups by SHA-256 and byte size. Add other approved backup directories as additional positional arguments if needed. Apply first uses those original bytes, then attempts an authenticated read from Blob for files missing locally. Missing files stay on their original storage mapping. The command never deletes local files or Blob objects and never re-encodes a video. It generates a real thumbnail from the source MP4. Backfilling changes only the storage field on the existing Neon row. Existing approval, caption, delivery and analytics data are preserved. Newly synced videos enter Awaiting Approval through the existing workflow. A corrected export follows the existing replacement and approval-reset rules.

Confirm the pending backlog appears once, then test an authenticated thumbnail, normal playback, seeking (HTTP 206), and MP4 download. An unauthenticated request must receive HTTP 401. Test Post for Me's upload path without creating or scheduling a post. The existing path streams the private source into Post for Me's temporary upload ticket only during an explicitly confirmed publishing flow. R2 remains private throughout.

Use repeated migration commands to resume partial backfills. Unmigrated rows continue to use Blob. Removing `STUDIO_MEDIA_STORE=r2` redirects future writes only. R2 credentials must remain configured for already-migrated rows.
