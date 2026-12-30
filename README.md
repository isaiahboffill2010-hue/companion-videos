# Companion Studio

Companion Studio is a private review and publishing dashboard for the existing Windows video studio. The six sections cover content review, destinations, scheduling, reporting and preferences. The Windows studio continues to produce videos independently.

## Vercel setup

1. Import this repository as a Next.js project on Vercel. Use the repository root, the default build command and the current supported Node.js LTS.
2. Connect a Neon PostgreSQL database and create a **private** Vercel Blob store. Choose allowances appropriate for video storage and reads. Check pricing before enabling any paid tier. The application initializes three tables on first use. Use separate credentials and stores for preview environments.
3. Set the values below under Vercel project environment variables. Keep them server-side and keep publishing disabled for initial checks. Redeploy after applying environment changes.

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Neon connection string with access to the dashboard tables |
| `BLOB_READ_WRITE_TOKEN` | Private Vercel Blob store token |
| `DASHBOARD_USER` | Single dashboard operator login |
| `DASHBOARD_PASSWORD` | Unique, strong dashboard password |
| `STUDIO_SYNC_TOKEN` | Independent randomly generated 32-byte-or-longer worker token |
| `POST_FOR_ME_API_KEY` | Existing Post for Me project key from the Windows shared file |
| `DASHBOARD_ORIGIN` | Canonical HTTPS origin with no trailing slash |
| `PROTECTED_SOCIAL_ACCOUNT_IDS` | Optional comma-separated IDs to permanently block destinations even if their usernames change. Include your TeacherLyft account IDs here. |
| `PUBLISH_ENABLED` | `false` for validation. Set to `true` only when ready for explicit publication or scheduling. |

The operator signs in using the browser’s HTTP authentication prompt. All dashboard routes, videos and downloads require authentication. Use the deployed HTTPS origin. Keep deployment protection settings compatible with the Windows worker reaching the production sync route. Configure the Post for Me project’s OAuth completion redirect to the dashboard origin.

[Private Vercel Blob](https://vercel.com/docs/vercel-blob/private-storage) · [Neon on Vercel](https://neon.com/docs/guides/vercel) · [Post for Me connection troubleshooting](https://docs.postforme.dev/guides/connection-troubleshooting)

## Windows sync

Leave the existing shared `Companion-Marketing/Creative-Director/.env.local` in place. Add `DASHBOARD_ORIGIN` and `STUDIO_SYNC_TOKEN` there. Keep `BLOB_READ_WRITE_TOKEN` in Vercel. Keep Gemini and Post for Me credentials in the same shared file. Use `FFMPEG_EXE` only if FFmpeg is absent from the Windows PATH.

From the dashboard checkout beside the marketing workspace:

```powershell
npm ci
& ./scripts/sync.ps1 -CheckOnly
& ./scripts/sync.ps1
& ./scripts/install-sync-task.ps1
```

Pass `-Studio 'C:\path\to\Companion-Marketing\Studio'` if the folders are elsewhere. The scheduled task checks every five minutes with single-instance execution under the current Windows user. Windows must be running and the user signed in. The worker only makes outbound connections. It verifies the approved technical and creative artifacts and MP4 hash, extracts a real thumbnail, writes assets straight to private storage and registers small metadata through a bearer-authenticated endpoint. Stable IDs and no-overwrite media keys make repeated runs safe. `Animating Worlds` is eligible for first sync. Local approval artifacts express export quality and each new dashboard video still starts in Awaiting approval.

The same sync task imports attributed Post for Me observations into the studio’s existing SQLite performance table. The creative director already reads that table. Analytics use actual provider fields and preserve missing metrics. Date filters use publication dates and the displayed metrics are lifetime values for the posts in that range. TikTok personal account analytics may omit watch time and follower growth.

## Publishing controls

All connections can be viewed. A connected account must be explicitly designated for Companion before it appears as a destination. TeacherLyft accounts are blocked by username and are never assigned by default. Review first, save platform copy, select destinations and confirm Publish Now or Schedule. Approve updates the review state only. Each platform/account has its own delivery state. A durable unique reservation and stable reference prevent repeat submissions, and uncertain writes are reconciled against the provider. Safe media-transfer failures can be retried with another explicit confirmation. Confirmed provider failures need operator review. A stuck submission may require checking the provider’s project history.

The calendar displays scheduled and published destinations. Open a scheduled video and use the date/time control to reschedule or cancel it before processing starts. Refresh reads published results and analytics. Preferred times, daily target and budget limit are workspace preferences. The dashboard makes no AI or billing mutations, and the existing production budget controls remain authoritative.

[Post for Me scheduling and lifecycle](https://docs.postforme.dev/guides/scheduling) · [Post analytics](https://docs.postforme.dev/guides/post-analytics)

## Local verification

```powershell
npm ci
npm test
npm run build
npm run dev
```

For local use, supply dashboard settings with an ignored local env file or process environment. Set `DASHBOARD_ORIGIN=http://localhost:3000` and use isolated development storage. The unit tests cover the auth, destination, confirmation, range, scheduling payload and metrics logic. Complete the first authenticated cloud sync and browser playback with publishing disabled after configuring Vercel. A successful production build does not provision those services.
## Managing social connections

Use **Connect another account** to start a fresh Post for Me authorization for the selected platform. Use the platform’s account switcher to pick a different profile. To restore an existing account, choose **Reconnect** on its row and authorize the same profile. The reconnect request preserves its existing Post for Me external ID. For account types that require a different setup, the reconnect button opens Post for Me.

Set the Post for Me project’s completion redirect to the dashboard origin. The Social Accounts page re-reads the official account list after authorization returns and when the dashboard regains focus. A short background refresh also runs after opening authorization. New identities appear under **Other accounts** until explicitly assigned. TeacherLyft and any `PROTECTED_SOCIAL_ACCOUNT_IDS` stay ineligible for Companion publishing.

**Hide from workspace** is a local preference. It removes the account from publishing choices and defaults while keeping the connection, assignment history and old deliveries. **Disconnect** requires confirmation and calls the official history-preserving disconnect endpoint. It affects all users of that Post for Me project. Resolve an account’s pending deliveries before disconnecting, hiding or removing the account from Companion.

[Post for Me authorization redirects](https://docs.postforme.dev/guides/connection-redirects) · [Disconnect and reconnect](https://docs.postforme.dev/guides/removing-accounts)

## Completed-video sync

The worker needs `DASHBOARD_ORIGIN` and `STUDIO_SYNC_TOKEN` in the existing marketing `Creative-Director/.env.local`. Keep the Blob store token in Vercel. Windows receives a short-lived upload token restricted to one private Blob pathname, content type and file size at a time. Completed uploads use the MP4 SHA-256 as their identity. Re-running sync reuses existing objects. The worker records failures in `Studio/state/dashboard-sync-latest.json` and retries each failed upload with bounded backoff.

Autonomous Studio jobs attempt sync immediately after writing their distribution draft. For direct Codex exports, register the finished MP4 with `scripts/sync.ps1 -Video <path-relative-to-Companion-Marketing> -VideoId <stable-id> -Title <title> -Description <description>`. The durable sidecar queues the video for automatic retry. Install the Windows task with `scripts/install-sync-task.ps1` to catch either kind of export after an interruption. All new finished videos start Awaiting Approval. The backfill and ongoing sync include only current completed production exports. Reuse the existing VideoId whenever you correct a video. The new MP4 replaces its predecessor in-place and resets it to Awaiting Approval. Delete Video removes it from the dashboard after confirmation. Its identity is retained privately so that automatic sync cannot recreate it, and Windows files stay in place.
## Publishing progress

After confirming an immediate publication, the progress window follows each selected destination independently. The upload bar uses measured bytes transferred to Post for Me. Processing stays open-ended until Post for Me reports a confirmed account result. Close the window freely and reopen progress from the video. A direct retry is available only for preparation or upload failures that occurred before a post request could be sent. Unconfirmed submissions are reconciled with read-only status checks and cannot be resent from the dashboard.
