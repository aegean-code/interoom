# Interoom development progress

## Current baseline — 2026-11-22 (Asia/Bishkek)

Existing React 19 / Vite app on Vercel, Supabase Auth/Postgres/Realtime. Continue the existing application and preserve production records.

Completed and deployed before this batch:
- Posts author relationship fix (PR #5).
- Admin registered-user directory, including unfinished accounts; 18 tests passed (PR #6, main `83d8262`).
- Existing globe favicon and public room chat. Do not rebuild these features.

## Priority 1 — private messaging deployed

Branch: `feat/private-messaging`.
- Reuse Supabase session, profiles, sidebar navigation, existing visual identity and error/empty-state conventions.
- Add participant-only conversations/messages, idempotent sending, read receipts, unread counts, owner deletion, blocking, reporting and opt-in online status.
- All schema changes additive. No production test users or artificial engagement.
- Permissions and message history were tested with disposable local PostgreSQL accounts. Hosted two-account delivery has not been tested; the owner explicitly approved releasing without that check on 2026-11-22.

## Validation and release

Release source: PR #8 (notifications) was merged into PR #7 (private messaging), and PR #7 was merged into main as `515075e` on 2026-11-22. Vercel completed the production deployment and the existing Interoom domains serve the release. Both additive database migrations have been applied without rewriting existing community content.

Production smoke check: the community landing page and new Messages navigation render successfully, and signed-out visitors see the private-message sign-in gate. The signed-in notification behavior was validated in the isolated browser harness; hosted two-account delivery remains untested as documented below. No additional account or live test message was needed for release.

Files:
- `src/messaging.jsx`, `src/messaging-api.js`, `src/messaging.css`: inbox/thread, member search, send retries, read receipts, deletion, blocking/reporting, presence preferences and responsive navigation.
- `src/main.jsx`, `src/community.js`, `src/routing.js`: integration, optional usernames and conversation URLs.
- `supabase/migrations/20261121180814_private_messaging.sql`: additive messaging tables, participant access controls, guarded RPCs, rate limits and Realtime publication entries. Apply before deploying the frontend that selects `profiles.username`.
- `tests/messaging.test.js`, `tests/messaging-client.test.js`, `tests/browser/`: database/client tests and an isolated browser harness excluded from production builds.

Validation:
- 34 automated tests pass, including existing posts/admin/routing checks.
- Production build passes; a large-bundle warning remains.
- Local browser checks passed for two-way sending, inbox/unread updates, read receipts, refresh persistence, block/unblock, reporting, peer deletion updates, opt-in presence and 390px mobile layout.
- The local harness uses real SQL and components with a substitute event bus. A live session connected successfully and member search was verified.
- Hosted bidirectional delivery and refresh remain unverified. Per the owner’s 2026-11-22 instruction, this is documented as a test limitation and does not block release. No production messages were created during the checks.

Current limitations:
- Profile images use initials; uploads are part of Priority 4.
- Report evidence is stored privately; the moderator review interface is part of Priority 5.
- Authentication email delivery remains unverified. The auth improvements are retained in draft PR #4 pending configuration and real delivery/callback checks.
- Google sign-in inspection is part of Priority 3.

## Priority 2 — notifications deployed

Branch: `feat/notifications`, based on the private-messaging branch. Implemented in PR #8: https://github.com/aegean-code/interoom/pull/8.

Implemented:
- Notification bell, red unread count, persistent history, individual/read-all controls and links opening the correct conversation or post.
- Database-triggered private-message, reply, reaction and username-mention notifications. DM notices are grouped per conversation and contain no message body; duplicate actions and self-notifications are suppressed.
- Notification rate limits and a five-recipient mention limit. Blocked actors are suppressed.
- Separate post/chat unread counts in room navigation, starting with new activity after rollout. Read markers advance only through loaded entries.
- Recipient-only RLS and server-controlled mutation functions. Stale single-item read requests cannot clear newer activity; mark-all uses a server snapshot.

Files: `src/notifications*.js*`, `src/notifications.css`, existing navigation/feed/routing integration, `tests/notifications*.test.js`, post deep-link regression and the browser harness.

Migration: `supabase/migrations/20261122053858_notifications.sql` adds notifications, room activity metadata, room read markers and guarded triggers/RPCs. This migration has been applied to production. No historical content is backfilled.

Validation: all 48 automated tests pass, including permission, deduplication, mention, rate-limit, pagination, read-state, room-counter and existing-feature checks. Production build and diff whitespace checks pass; the large-bundle warning remains. Browser checks cover immediate badges, refresh persistence, individual/read-all controls and opening a DM from its notification. The notification panel also passed the 390px mobile check with no horizontal overflow. The preview and production builds completed successfully. Production release used the automated tests and isolated browser checks, without requiring a second live account.

Not yet included: friend-request/acceptance notifications depend on Priority 4; followed-community preferences depend on Priority 8. Current rooms use navigation counters. Profile images still use initials until profile uploads exist. Hosted two-account Realtime verification is an outstanding optional check, not a release gate.

## Priority 3 — Google sign-in deployed and verified; SMTP pending

Draft PR #4 (`fix/auth-email-delivery`) has been brought up to date with the deployed messaging and notification changes.

Implemented:
- Safe authentication errors, verification resends and a shared 60-second email request cooldown, including duplicate-request protection.
- Separate recovery, verification and Google callback handling, including expired links and failed callbacks when an older session remains valid.
- Continue with Google using the existing Supabase Auth client and PKCE. The button is shown only when the project's public settings report Google enabled. Google display names can prefill profile setup.
- No Resend or Google client secret is exposed to the frontend. Accounts, messages and existing database records are unchanged.

Validation: all 67 automated tests and the production build passed on 2026-11-25. Tests use disposable local databases or a mocked Auth transport; no live email or production test records were created. Browser checks covered auth form navigation and hidden Google controls while the provider is disabled. The existing large-bundle warning remains.

Remaining release gates: verify the Resend sending domain, create a domain-restricted sending credential, configure Supabase SMTP and confirm real verification/reset delivery. Configure the Google OAuth client, provider and exact callback allowlist, then validate a real Google sign-in. Dashboard access and credential setup are still pending; the frontend alone does not fix the production email quota. See `docs/auth-email-rollout.md` for setup and release checks.

2026-11-26 setup check: Resend reports that all required DNS records are missing. Registrar sign-in still needs to complete before those records can be added. No sending credential has been created and no production authentication settings have been changed. Code and validation are saved in PR #4; production remains on the existing release.

Later on 2026-11-26, the owner configured Google OAuth in Supabase; the public settings now report Google enabled. The exact production Google return URL is allowlisted. The sign-in screen now offers Continue with Google or Continue with email, using Interoom's existing globe, cream, forest green and terracotta styling. All 67 automated tests and the build pass; desktop, 390px mobile, email navigation and cancelled Google callback checks passed. This Google/UI release proceeds separately from the unconfigured Resend transport. Production Google login and refresh persistence remain pending the release test.

Files: `src/auth.js`, `src/main.jsx`, `src/style.css`, `public/google-g.png`, `tests/auth.test.js`, and the rollout guide. No new migration is required.

Production verification: PR #4 merged as `f1725ac` and Vercel completed the production deployment. The live Google OAuth flow authenticated the owner's existing account, retained its profile and admin access, returned to the clean homepage, and persisted after refresh. No existing accounts or content were replaced. The Google/email chooser passed desktop and mobile checks. Resend DNS/SMTP delivery remains a separate unfinished task.

## Priority 4 — friends and profile details implemented

Implemented on `feat/friends-profiles`: a searchable Members page, Discover/Friends/Requests tabs, send/accept/decline/cancel/remove controls, friend-request and acceptance notifications, editable bios/interests/languages, discovery and request preferences, and entry into existing private messaging. Styling follows the current cream, green and terracotta palette. Existing names, schools, accounts, messages and records remain intact.

The additive `20261126175754_friends_profiles.sql` migration uses verified-member RPCs and participant-only RLS. Only the recipient can accept a request; crossed requests never auto-accept. Blocking hides peers and ends pending/accepted friendships. Limits are 10 new requests/hour and 50/day, with a seven-day retry cooldown; cancelling cannot clear the rate log. Profile data is shared only through the member directory, with owner-only raw profile details. No email addresses are returned.

Validation: all 76 automated tests pass, covering existing features plus permissions, lifecycle, privacy, rate limits, blocks, notification deduplication, pagination and message preferences. The production build and whitespace checks pass; the existing bundle-size warning remains. Isolated browser tests use real SQL and the actual React components: request/notification, acceptance/notification, refresh persistence, profile edits, interest search and opening a message conversation all passed. A 390px frame passed with no horizontal overflow. No production test requests or messages were sent. Hosted two-account Realtime verification remains optional, as previously agreed.

Files: `src/members*`, navigation/routing and notification integration, the new migration, `tests/members.test.js`, and the isolated members browser harness. Profile image uploads are implemented in the next update below. The migration is applied to production as `20261126175754`. Live permission inspection confirms anonymous access and internal helper execution are denied. The security advisor reports only an intentional no-policy notice on the new private rate log; other warnings concern existing objects/settings. PR #9: https://github.com/aegean-code/interoom/pull/9.

## Next priorities

3. Resend DNS/SMTP completion and real verification/reset email delivery (Google sign-in is live and verified).
4. Profile photo release verification (implementation and isolated checks complete).
5. Student verification and moderation — implemented; production rollout in progress (see below).
6. Navy/blue visual refresh while preserving globe branding.
7. Aggregated admin analytics.
8. Community memberships and richer post interactions.
9. Map, founding badges, language exchange and events.

Update this file after each tested commit with files, migrations, results and any required user action.


## Profile photos — implemented and tested (2026-11-27)

Added Choose/Change/Remove photo in both the account profile dialog and Members → My profile. A circular preview supports zoom and horizontal/vertical framing. JPG, PNG and WebP files up to 8 MB are decoded and re-encoded as 512px JPEGs, stripping source metadata. Initials remain the fallback. Photos appear in post/reply/room-chat author rows, private-message lists and headers, member cards, notifications, ambassadors and the account button.

The additive `20261127160225_profile_photos.sql` migration is applied to the existing project. It creates a private `profile-photos` bucket, owner-scoped immutable uploads, a four-object per-user cap, a 512 KB JPEG storage limit, and guarded profile publishing with a stale-write check. Other users cannot change/delete a photo; unpublished/previous photos are owner-only. Current photos use short-lived signed URLs for verified members, excluding blocked peers. Existing accounts, text profiles and messages are preserved.

All 84 automated tests and the production build pass. Tests cover owner/anonymous/unverified permissions, cross-account writes, stale saves, quota/type/size restrictions, blocked access, propagation through existing RPCs, signed-URL deduplication, failed uploads and cleanup. The browser harness uses real isolated SQL with a local Storage transport: unsupported-file rejection, crop preview, save, display in another member's card, refresh persistence and removal passed. The open editor fits a 390px frame without horizontal overflow. The existing bundle-size warning remains.

Files: `src/avatar*`, `src/photo-image.js`, existing avatar/data-query integrations, the migration, `tests/avatar.test.js`, Storage fixtures and browser harness. Production rollout status is recorded in the accompanying PR.


## Priority 5 — student verification and moderation (2026-11-29)

Added a Student verification page in the existing navigation. Members with confirmed emails and completed profiles can submit a private request tied to their saved school. Admin panel now has Registered users, Verification and Reports tabs. Admins can approve/decline requests with feedback or revoke a badge; no one can approve their own request. Badges appear on member cards, account profiles and community authors. Changing school invalidates the badge and any pending request. This release keeps existing access unchanged; verification is a reviewed badge, not an automatic claim of eligibility or school endorsement. Requests accept text and an optional school website, with explicit guidance against sending identity documents or private contact details.

Reports from posts, replies, room chat and reported private-message snapshots enter an admin-only queue, including existing reports. Admins can record a review/dismissal, or hide/restore community content. Hidden posts also hide their replies/reactions and stop accepting new replies/reactions; hidden activity no longer contributes unread counts. Original content is preserved. Private-message review shows only the reported snapshot and does not grant admins inbox access, delete messages or impose account restrictions. Review actions are logged privately and protected against stale saves.

The migration `20261129141232_student_verification_moderation.sql` is applied to the existing Supabase project. Live privilege checks confirm anonymous calls, direct private-table reads, helper execution and client visibility writes are denied. The security advisor adds only the intentional no-policy notices for private tables; previous warnings are unchanged. The additive migration introduces private verification requests, moderation cases and review history, a read-only public badge relation, and server-controlled visibility flags on community content. Existing accounts, messages and profiles are retained. Requests are capped at three per day; community and DM reports share a ten-per-hour cap. No real verification or moderation decisions were made during implementation.

Validation: all 95 automated tests pass, including permission boundaries, self-approval denial, stale writes, school changes, revocation, privacy, quotas, report import, reversible hiding, dependent content and unread state, DM isolation and pagination. Build and whitespace checks pass; the existing bundle-size warning remains. Isolated browser checks passed request → admin approval → badge after refresh, hide → absence from community → restore, and a 390px layout with no horizontal overflow. Production rollout and live read-only checks are recorded in the release PR.

Files: `src/trust*`, navigation/profile/badge integration, `supabase/migrations/*_student_verification_moderation.sql`, `tests/trust.test.js` and the isolated trust browser harness. Resend SMTP remains unfinished and is not changed by this release.

## Student Globe (2026-12-01)

Added a Student Globe entry from the homepage and navigation. The globe supports drag, touch, keyboard rotation, zoom and reset. Signed-in members with confirmed emails and completed profiles can search represented countries, select one on the globe or in the list, and open Members with an exact country filter. Country counts use saved profile countries and respect member discoverability and blocks. The lookup recognizes common spellings and country codes in existing profiles. Geographic outlines come from the bundled Natural Earth dataset.

The globe lives in `src/student-globe.*` and `src/globe-map.*` and uses the existing Members, navigation and routing modules. Migration `20261201140028_student_globe.sql` adds guarded country counts and country-filtered directory RPCs. Apply it before deploying the frontend. Production rollout is pending.

All 98 automated tests and the production build pass. Desktop and mobile Chromium checks exercised the sign-in gate, country counts and filtering against isolated PostgreSQL fixtures, map controls, touch gestures, search, browser Back and reload. The local fixtures use a substitute Auth and REST transport.

### Cities and schools

Select a country to see city pins, then select a city to browse its schools. The location panel includes search, breadcrumbs and links to Members filtered by city or school. The map uses geographic city centers and groups schools under each city. Members choose their optional city and school-sharing preference under Members → My profile → Student Globe. Existing discovery settings and blocks govern all three levels.

Apply `20261201141147_student_globe_places.sql` and `20261201141148_student_globe_city_catalog.sql` after the original globe migration and before deploying the frontend. The catalog contains 7,282 cities from Natural Earth. Existing profiles gain city and school entries when members choose to share them. Production rollout is pending.

All 102 automated tests and the production build pass. Desktop and 390px Chromium checks covered city pins, keyboard school selection, school visibility and filtering, Back and reload, and saving or removing a profile city against isolated SQL fixtures.

## December roadmap — email delivery blocked on DNS (2026-12-02)

The hosted database lists all three Student Globe migrations as applied under versions `20261201190617`, `20261201190631` and `20261201190640`. The December roadmap keeps the current cream, forest-green and terracotta palette and supersedes the earlier navy/blue refresh idea.

Email rollout checks found no publicly resolvable Resend DKIM, SPF or feedback MX for `auth.interoom.org`. GoDaddy hosts the zone. The Resend domain dashboard requires sign-in to copy the provider's exact records. Once those records are published and Resend verifies the domain, configure a domain-restricted sending key in Supabase SMTP and use a designated test inbox for signup, resend and recovery. The updated `docs/auth-email-rollout.md` records the names and setup steps.

Production public Auth settings show Google and email signup enabled and email confirmation required. The recovery and Google return pages responded successfully. All 19 focused Auth tests passed, including callback handling and cooldowns. Live delivery and successful email-link callbacks remain unverified. No production records, Auth settings, or migrations changed in this batch.

## December roadmap — narrow-screen polish (2026-12-02)

The signed-in header gives room search its own row on narrow screens. The menu, unread indicators and account control stay reachable, and the notification panel fits the viewport. Member tabs now use compact counts, and long handles and names wrap in member cards and private-message lists. Messaging rows show an inset keyboard focus outline.

Changed `src/style.css`, `src/members.css` and `src/messaging.css` only in the app. The build and whitespace checks passed. Isolated Chromium checks verified 320px and 390px header layout, menu and notification controls, compact Members tabs, long names and keyboard focus in messaging, and inbox navigation. No production test records or schema changes. Next up is the admin analytics tab.

## December roadmap — admin analytics (2026-12-02)

Added Analytics to the existing admin panel. The dashboard shows current registered users, verified students, stored posts and pending reports. An inclusive UTC date range controls registrations, posting, public and private messaging, active private conversations, friend requests and acceptances, verification requests and chatroom rankings. Country statistics use recognized profile countries and group countries with fewer than three members.

Daily, weekly and monthly active users count distinct confirmed accounts with a recorded interaction or signed-in visit in the 1, 7 or 30 days ending on the selected end date. Seven-day retention counts registrations with seven complete follow-up days and measures whether they returned on any of days 1 through 7. Historical activity uses stored interactions. Earlier passive visits, deleted records and acceptances without a retained record are unavailable. The browser records only an account's first visible signed-in visit per UTC day in a private table. Analytics returns aggregate counts without account identifiers, addresses, message contents or verification evidence.

Changed `src/analytics.jsx`, `src/analytics.css`, `src/trust.jsx` and `src/main.jsx`. Additive migration `20261202095736_admin_analytics.sql` adds guarded RPCs, private activity counts and date indexes. All 107 tests and the production build passed. The browser checks used the real admin route with an isolated transport at 1280px and 390px and covered filters, chart values and denied access. The SQL tests in `tests/admin-analytics.test.js` cover permissions, aggregate accuracy, UTC boundaries, retention and visit deduplication.

Supabase applied `admin_analytics` as hosted version `20261202100305`. A read-only database check matched the dashboard's registered-user total against Auth, confirmed a non-admin was denied, and confirmed anonymous clients cannot execute the RPC or read private visit rows. The security advisor reports the expected no-policy notice for private tables. Vercel built the feature-branch preview from `0f5f2b8`. The frontend awaits a production merge. Next is school-email evidence for the existing student verification workflow.

## December roadmap — confirmed school email evidence (2026-12-02)

Admins can manage approved domains and international-student eligibility criteria in **Admin → Verification → School email domains**. A student whose confirmed Interoom account email matches an active domain for their saved school can attach domain ownership as evidence. Reviewers see the domain and eligibility criteria. Another administrator must independently confirm eligibility before awarding a badge. Changes to the account email, confirmation, school or domain configuration are checked at review. The existing manual request, feedback, cancellation, shared duplicate protection and badge revocation remain available.

Changed `src/trust.jsx`, `src/trust-api.js`, `src/trust.css` and `tests/trust.test.js`. Additive migration `20261202100313_school_email_verification.sql` adds the private domain registry and proof fields to the existing private request table. The private proof fingerprint stays in the database, and the raw address stays in Supabase Auth. The domain registry starts empty. Isolated Chromium covered domain changes, application, eligibility approval and the badge at 390px. All 110 tests and the production build passed, including address-change and unauthorized-access checks.

Students using a different school address can apply manually. A separate address challenge still needs a verified sender and a server-side email integration after the Resend rollout. The next community batch will add optional room memberships and private post bookmarks to existing rooms.

Supabase applied `school_email_verification` as hosted version `20261202100830`. A read-only check confirmed the admin queue and registry work, ordinary users are denied, and private proof fingerprints stay out of responses. The hosted check did not add any domain entries or make verification decisions.

## December roadmap — room memberships and saved posts (2026-12-02)

Members can join or leave existing rooms from the room heading and save or unsave a post from its actions. The main feed adds Joined rooms and Saved filters. Saved is paginated and can retrieve older posts beyond the recent feed. Joining is optional. Existing posts and room chats remain accessible as before, and notification links still load the exact post. Hidden posts stay out of the saved feed.

Changed `src/main.jsx`, `src/community.js`, `src/posts.js`, `src/style.css`, `tests/posts.test.js` and `tests/community-memberships-bookmarks.test.js`. Additive migration `20261202100816_community_memberships_bookmarks.sql` adds owner-only membership and bookmark tables. It does not create any memberships or bookmarks. All 115 tests and the production build passed. Isolated Chromium at 1280px and 390px covered joining and leaving, the Joined filter, saving and unsaving, older bookmarks, refresh, and exact-post links.

Supabase applied `community_memberships_bookmarks` as hosted version `20261202101158`. The hosted check confirmed row security, denial of anonymous reads and denial of client-supplied owner IDs for both tables.

Next community work includes server-side post search, trending, richer threads, scoped room moderation and additional topics. Later discovery, school communities, founding badges, language exchange, study groups and profile customization are still queued in roadmap order.

## Required registration and campus locations (2026-12-03)

Based on `main` at `fefc462`. New email registrations choose a country and a school or university before creating an account. Email and Google identities both finish registration through the same validated database transaction. Returning sessions resume unfinished registration. Supabase takes a private snapshot of all existing Auth identities when the migration runs, including accounts with incomplete profiles and pre-existing Google users. Those accounts keep their current access and can optionally link a campus. Registering or linking a campus does not grant a Verified Student badge.

The Student Globe supports mouse-wheel zoom around the pointer, pinch zoom around the gesture midpoint, button zoom, reset, and rotation by drag and keyboard. The country and city navigation still use their existing map and filters. City views can now show dots at reviewed campus coordinates and group nearby dots for selection. Each dot represents at least three other members visible to the viewer who opted into campus sharing. Discoverability and both directions of blocks apply to the count and linked Members filter. Legacy school links also follow the three-member threshold, and legacy school names stay out of campus placement until a member voluntarily links an institution.

Use Admin panel → Institution locations to review submissions, correct coordinates, and record a public source. The country and city catalog remain in use. If the exact campus city is missing from the catalog, add the city with documented city coordinates before publishing its campus. The institution catalog stores campus locations once so the globe makes no geocoding calls. The starter catalog includes seven school and university campus entries. The American University of Central Asia, Bishkek International School, University of Central Asia’s Naryn and Khorog campuses, and Yokohama International School have reviewed locations. UWC Atlantic College and MIT remain listed for registration with their globe locations pending. [AUCA campus address](https://www.auca.kg/en/contact_us/) · [AUCA campus point](https://yandex.com/maps/10309/bishkek/house/Y00YcAVnSkIFQFpofXRwcH1mYA%3D%3D/) · [Bishkek International School](https://www.ibo.org/school/049262/) · [University of Central Asia](https://ucentralasia.org/contact-us) · [Yokohama International School](https://yis.ac.jp/contact/)

Files include `src/registration.jsx`, `src/auth.js`, `src/community.js`, `src/main.jsx`, `src/style.css`, `src/globe-camera.js`, `src/globe-map.jsx`, `src/student-globe.jsx`, `src/globe-profile.jsx`, `src/members.jsx`, `src/campus-admin.jsx`, `src/trust.jsx`, the two migrations, and the related database, camera and browser fixtures.

Validation passed for all 110 automated tests, the production build, and desktop and mobile Chromium against the actual application and isolated Postgres using substitute Auth, REST and Realtime transports. Browser checks covered email and Google entry, required fields, refresh and direct-link gating, wheel and pinch zoom, drag, campus drill-down, and the admin location queue. Both migrations also passed the registration and campus suite over the three roadmap migrations present in hosted Supabase.

The additive migrations are present in production as `20261203042500_required_registration` and `20261203042514_verified_campus_globe`. PR #14 merged as `f488c0f` and Vercel marked that production deployment Ready. Supabase’s existing email transport and the new registration path through the Google production callback still need a hosted smoke test with owner-controlled accounts. No new geocoding credentials are needed.

## Roadmap integration with registration (2026-12-03)

PR #13 was reconciled with `main` at `f488c0f`. The combined frontend retains the registration gate and Institution locations tab and adds the roadmap’s Analytics and school-email review controls, optional room memberships, saved posts, and mobile fixes. The conflict resolutions are in `src/main.jsx` and `src/trust.jsx`. Membership and school-email test fixtures now create legacy identities before the registration snapshot.

All 123 automated tests and the production build passed. Isolated Chromium checked the combined admin tabs, school-email controls, room joining and saved posts, Globe drill-down and Back, and the 390px registration gate. Hosted read-only checks confirmed all three roadmap migrations, the expected grants and row security, and the restrictive registration policies on memberships and bookmarks. The production migration IDs above differ from their local filenames, so the release does not replay existing migrations.

PR #13 merged as `6a3e9c3`. Vercel marked that production deployment Ready. The live `www.interoom.org` entry and its JavaScript asset served the combined registration and roadmap frontend. The Resend checks and remaining owner steps are in [Authentication email delivery](docs/auth-email-rollout.md). Live signup and recovery delivery remain unverified.

## December roadmap — Student Globe locations (2026-12-03)

The existing country and city drill-down now includes verified public campuses independently of student participation. City points use the existing geographic catalog, with filled markers for cities shared by discoverable students and outlined markers for campus locations. Campus dots use separately reviewed coordinates. Nearby dots still open a choice list. A selected campus shows its institution, city, and country. The school count and directory link require at least three other discoverable members who shared that school and pass both block checks.

Files are `src/student-globe.jsx`, `src/student-globe.css`, `src/globe-map.jsx`, `src/globe-map.css`, `tests/registration.test.js`, and `tests/members.test.js`. Migration `20261203131118_public_campus_globe.sql` extends the existing Globe RPCs with public catalog entries. The existing thresholded school list remains available for older clients. The migration adds no campus records and uses only previously reviewed coordinates.

All 124 automated tests and the production build passed. Chromium at 1280px and 390px verified a campus-only country, search, city selection, clicking a campus dot, the member-directory gate, zoom, reset and Back. The migration passed in isolated PostgreSQL and is present in hosted Supabase as `20261203131929_public_campus_globe`.

PR #15 merged as `4f0cfa6` and Vercel marked the matching production deployment Ready. The live site served the updated Globe asset. Hosted read-only checks confirmed the reviewed Yokohama campus coordinates, the country navigation entry, and the anonymous access gate. [Student Globe pull request](https://github.com/aegean-code/interoom/pull/15) · [Vercel deployment](https://vercel.com/interoom/interoom/94HEMxUbcNcxYqNezuwKCGae7mCC)

## December roadmap — Interoom Campus pilot (2026-12-03)

Interoom Campus adds searchable community pages and links from Globe campuses that have an enabled community. Admins can enable a listed institution under **Admin → Institution locations**, add school information, and assign Campus moderation to an approved member who already has the matching school ambassador role. School moderators can review applications and reported posts and pin discussions as announcements.

Members request access from a linked institution. A school moderator independently approves eligibility before a member can join the room. The approval queue shows existing student verification, which is tied to a school name. The pilot relies on approval for the exact institution. Leaving preserves discussions, and changing the linked institution revokes approval. The member directory respects discoverability and blocks and requires at least three other eligible members. The Campus feed uses existing posts, replies, reactions, bookmarks, and reporting. Campus posts emit no general-room notifications.

Migration `20261203131640_interoom_campus.sql` adds private community and approval metadata, room-level access policies, announcement pins, and scoped moderation over the existing reporting system. It creates no rooms or membership records on its own. The Globe prerequisite is already in production. Apply the Campus migration with the pilot release and enable campuses only for participating institutions. No hosted data or schema changed for this pilot.

Files include `src/campus.jsx`, `src/campus-api.js`, `src/campus.css`, and the existing admin, Globe, routing and post integrations. All 131 automated tests and the production build passed. Isolated PostgreSQL verified admission, read and write permissions, block and discovery rules, pinning, scoped reports, and school-change revocation. Chromium checked creating a community, opening it from the Globe, requesting and approving membership, assigning a moderator, joining, posting, pinning, reporting, hiding, and leaving at desktop and mobile sizes.

Optional institution images and automated admission from a future institution-scoped verification record remain open. The existing email delivery blocker is independent of Campus.

Draft PR #16 targets `main` after the Globe merge and has a successful Vercel preview build. [Interoom Campus pull request](https://github.com/aegean-code/interoom/pull/16)

## December roadmap — personalized discovery (2026-12-03)

Members → For you recommends discoverable accounts with shared interests, languages, academic subjects, international experiences, discoverable mutual friends, or shared discussion rooms. Each card explains its matches and the tab has search and match-type filters. Established friendships and pending requests remain in their own tabs. The deterministic ranking rotates equal-score matches weekly. Shared room matches require both students to opt in and exclude Campus memberships.

Migration `20261203133050_member_recommendations.sql` adds optional fields and owner settings to the existing member details and guarded RPCs for profile editing and recommendations. Existing profile fields stay compatible with older clients. Changes are in `src/members.jsx`, `src/members-api.js`, `src/members.css`, and the Members SQL and browser suites. All 132 automated tests and the production build passed. Desktop and 390px Chromium against isolated PostgreSQL verified profile edits, recommendation explanations and filtering, and regular discovery. The batch is staged for review with the welcome changes. Apply the migration before enabling the new frontend in production.

## December roadmap — optional welcome after registration (2026-12-03)

After a new student finishes the required registration, Getting started links to profile photos, interests and languages, the student's Campus community when available, recommended students, and the room directory. Students can skip to the current homepage or return from their account profile. The checklist reads existing profile and membership data to reflect saved progress. Existing accounts keep their registration exemption.

Files are `src/getting-started.jsx`, `src/getting-started.css`, and the existing avatar, registration, Members and routing integrations. No additional database migration is needed. All 133 automated tests and the production build passed. Chromium checked the post-registration flow for email and Google identities with isolated Auth responses, the legacy-account exemption, skip and resume, all five destinations, saved profile details, and a 390px layout. Discovery and welcome are staged in draft PR #17, based on the Campus pilot. [Discovery and onboarding pull request](https://github.com/aegean-code/interoom/pull/17)

## Remaining December roadmap

The next batch is the existing Posts feed. It needs server-side search, activity-based sorting and trending, better threading and long-discussion pagination, and community filters. Campus pilot posts already support pinned announcements and school-scoped moderation. Founding Member badges, language exchange, and study groups and events remain queued after Posts. Continue to track the separate Resend verification and delivery work in the [email rollout guide](docs/auth-email-rollout.md).

## Legal, privacy, safety and accessibility audit (2026-12-05)

Audited main at `ac66821`, the public deployment and the hosted Supabase permission catalogs. [LEGAL_AUDIT.md](LEGAL_AUDIT.md) records severity, evidence, data flows, laws requiring review, pending operator details, and release verification. The unfinished legal drafts are retained separately for operator and counsel review.

- Staged a private owner-only school lookup, followed by a frontend change and a migration that limits school fields, protects hidden profiles in direct reads and search, and keeps Globe city and campus data aggregated. The Globe lists public verified campus points and links to students at country level. Existing eligible campus access and visible community attribution are preserved.
- Added private member reports to the existing queue and added Community Guidelines, Safety and content reporting, and Privacy controls to the footer and registration. Existing post, room, campus and private-message moderation paths remain in place.
- Self-hosted DM Sans with license notices. Added Vercel header configuration, improved mobile drawer focus, skip navigation and contrast, and checked reduced motion and keyboard operation on the Globe.
- All 16 test files passed. The focused registration suite passed after the final report-policy update. Production build and diff checks passed. The local desktop and mobile Chromium smoke tests and targeted axe scans passed. The production dependency audit reported zero advisories.

The changes are prepared for review on `audit/privacy-safety-review`. The staged rollout is pending. Apply `20261205123145_own_profile_school.sql` and `20261205123342_report_member_profiles.sql` first, deploy the compatible frontend, then apply `20261205123941_enforce_student_privacy.sql` and verify the hosted flows with controlled accounts. Operator identity and contact information, age/market policy, rights and retention procedures, and supplier configuration remain open.

## Posts update — search

Based on main at `a2864aa`. The existing feed now sends title, body, and reply searches to PostgreSQL. Search supports case-insensitive word prefixes, a room filter, relevance and recency, and pagination. The public feed excludes Campus by default. Joined, Saved, and Campus search all use the current viewer's row policies. Blocks apply in both directions to feed posts, replies, and reactions.

Files include `src/main.jsx`, `src/posts.js`, `src/community.js`, `src/style.css`, and `tests/campus.test.js`. Migration `20261205180046_post_search.sql` adds optional titles, partial GIN indexes, and an invoker-only search RPC. Existing posts keep their bodies and can have no title.

The focused Campus/search suite and Vite production build passed. Hosted policies were checked read-only. This batch is committed locally and awaits rollout with the remaining Posts work. Next is server-side feed sorting.

## Posts update — feed sorting

Latest, Trending, and Popular now share the feed and its All rooms, Joined rooms, and Saved filters. Trending uses eligible activity from the past seven days with a 48-hour half-life. Popular counts overall participation. A member can contribute one reply signal and one reaction signal per post, and authors' own activity is excluded. Removing and re-adding a reaction does not refresh its timestamp. Existing undated reactions contribute to Popular.

Files include the Posts UI and data loaders, `src/style.css`, and `tests/campus.test.js`. Migration `20261205180325_ranked_post_feeds.sql` adds ranked pagination, indexes, and private first-reaction history. Campus announcements retain priority within their room.

The focused suite and production build passed. The batch is committed locally and awaits rollout. Next is threaded replies.

## Posts update — threaded replies

Replies can target a comment in the same post. Branches open on demand, use separate pages of 20, and follow the selected newest/oldest order. Editing is restricted to the author. A removed, moderated, or blocked parent does not cause its visible descendants to disappear. Reply and mention notices still use the existing notification infrastructure. Public nested replies notify the parent author without duplicating an existing mention or post-owner notice. Campus retains its existing notification isolation.

Files include `src/main.jsx`, `src/community.js`, `src/style.css`, `tests/campus.test.js`, and migration `20261205180328_threaded_replies.sql`. The migration preserves existing top-level replies and adds a same-post parent key, edit permissions, and a paginated invoker RPC.

The eight focused database checks, build, and diff check passed. The batch is committed locally and awaits rollout. Browser verification is pending. Next is post images.

## Posts update — private image attachments

Post creation accepts up to four JPEG, PNG, or WebP images, with previews and removal. The existing profile photo decoder prepares smaller local previews. A Vercel Node.js function validates the bytes and re-encodes them with Sharp, discarding source metadata. Published images open in an accessible dialog. The private Supabase bucket accepts server writes only. Image requests use the viewer's JWT to verify that the viewer can still read the parent post. The frontend receives no permanent or signed Storage URLs.

Files include `api/post-images.js`, `server/post-image.js`, `src/post-images.jsx`, the Posts integration and styles, `vercel.json`, and the focused attachment and Campus tests. Migration `20261205180330_post_images.sql` adds protected image metadata, transactional publication with a retry ID, and an orphan cleanup queue. The daily cleanup uses the Storage API and retains files tied to post moderation cases. Moderation evidence stays in the private bucket.

The nine focused database checks, two image codec tests, production build and diff check passed. The batch is committed locally. Production rollout requires the database changes, a server-only `SUPABASE_SECRET_KEY` or `SUPABASE_SERVICE_ROLE_KEY`, and a Vercel `CRON_SECRET`. The real hosted image transport and cleanup remain unverified. Next is post creation polish.

## Posts update — composition and exact links

The existing composer now has an optional 120-character title, a 2,000-character body, and a clearly labeled room or Campus destination. It reports image preparation, upload, and publishing progress. A failed request retains the draft and previews. Successful staged uploads are reused when retrying, and the same request ID prevents duplicate publication after a lost response. An expired attachment can be uploaded again.

Publishing opens the exact saved discussion. Public links retain their existing route, and Campus links include the institution and continue through the existing membership gate. Files include `src/main.jsx`, `src/routing.js`, `src/style.css`, and the focused routing and Campus tests. The image migration supplies the existing retry mechanism and a dedicated expired-upload error.

The focused routing and Campus suites and production build passed. The batch is committed locally and awaits rollout. Next is the small visual pass and desktop/mobile verification.

## Posts update — accessibility and responsive spacing

Kept the current colors and card layout. Feed actions wrap at narrow widths, reply actions have larger touch targets, usernames can wrap, and search has a visible focus treatment and descriptive loading and empty states. Reply controls identify the discussion they expand. Exact links bring the post into view.

Files include `src/main.jsx`, `src/async-ui.jsx`, and `src/style.css`. No database migration. The production build passed. Chromium ran the real app at 1280px, 390px, and 320px with isolated HTTP responses, covering search, feed controls, threaded discussion, image previews and lightbox, input preservation after a failed publish, and reloading the exact post link. No production records were used. This batch is committed locally and awaits rollout. Next is request consolidation, pagination, and full regression testing.

## Posts update — feed delivery and final validation

Search results, Latest, Trending, Popular, Saved and Joined now return the visible cards, author attribution, counts, reaction state, bookmarks, and attachment references in a single Supabase request. Search and sort stay selected when changing the room scope. Latest uses cursor pagination for public-room, Joined, and Saved browsing. Search, ranked pages, and pinned Campus discussions use bounded server pages. Likes and ordinary save actions update the card in place. Superseded feed requests are cancelled, and the feed still refreshes when the user returns to the tab.

Files include `src/posts.js`, `src/community.js`, `src/main.jsx`, `src/async-ui.jsx`, and the Posts, Campus, and attachment tests. Migration `20261205181454_post_feed_delivery.sql` adds the consolidated invoker RPC. The image handler follows Vercel's standalone Node function signature and checks the caller's row-level access before using the Storage service credential. Post image and profile photo validation share the same file-signature checks.

All 18 test files, the Vite production build, and the whitespace check passed. The runtime dependency audit reported zero advisories. Chromium at 1280px, 390px, and 320px verified search, sorting, threaded replies and edits, upload previews and removal, the larger image viewer, a failed publish and retry without a duplicate, and an exact link after reload. Isolated PostgreSQL verified hidden and blocked content, Campus access and revocation, author-only edits, report evidence retention, and Latest pagination across a concurrent insert. Substitute browser transports and isolated Storage metadata were used. No production users, posts, or engagement were created.

Release status: production was checked read-only and still has the December 5 profile guard and Campus access guard. The Posts migrations and Vercel changes are staged on the feature branch. Apply the five new migrations in filename order to the target database. Hosted migration history has different timestamps for some existing migrations, so verify the target history and apply only these new files. Configure a server-only Supabase service credential and `CRON_SECRET` on Vercel, verify private attachment access and cleanup in a staging deployment, then release the compatible frontend. For You was optional and is deferred.

## Coordinated release — institution management

The release branch starts at Posts 2.0 commit `152324d` and retains all seven Posts commits. The existing Admin → Institution locations page now supports adding and editing institutions, reviewing proposed coordinates, and importing up to 100 CSV records with a server-validated preview and per-record report. The existing unique campus identity prevents duplicate records. Imports remain private and pending. Approval adds the public map point and can add a missing city using the reviewed campus as an approximate city position. Editing keeps the institution ID, and publishing a location does not enable Campus or award student verification.

Files include `src/campus-admin.jsx`, `src/institution-csv.js`, the existing country picker and styles, and registration/CSV tests. Additive migration `20261205184645_manage_institutions.sql` reuses the existing catalog and location review RPC. Nine isolated PostgreSQL registration and privacy checks, two CSV tests, the Vite build, and whitespace checks passed. Production is unchanged.

## Coordinated release — member badges

Existing Verified Student and School Ambassador badges remain in place. Founding Member uses the first 100 active eligible student verifications at rollout, ordered by recorded approval time and member ID, followed by serialized new approvals. The award remains after a verification is revoked, and account deletion does not reopen a slot. Admins can award or revoke Community Contributor with a recorded reason. Early Supporter requires an administrator to set an exclusive registration date at midnight UTC and approve eligible recipients individually. No cutoff is seeded, and the first award locks it.

Files include `src/badges.jsx`, existing account, member, author and admin interfaces, and badge coverage in the registration suite. Migration `20261205184648_member_badges.sql` protects the award ledger and audit trail, blocks self-assignments, and adds badge attribution to the existing feed and thread request. All 11 focused database checks, five feed-client tests, the production build, and diff checks passed. The feature branch is staged and production is unchanged.

## Coordinated release — school discovery

Student Globe and Interoom Campus now share a paginated public institution search by name, city, and country. Listings distinguish a verified location from a location awaiting review and an enabled Campus community from a public catalog entry. Verified results link to the existing Globe point. Participating listings link to the existing Campus entry and access gate. The public search returns institution details only, with no student affiliations or activity counts. The December 5 Globe and member-directory permissions are unchanged.

Files include `src/institution-directory.jsx`, the existing Campus and Globe routes, `src/campus-api.js`, and focused catalog/privacy tests. Migration `20261205184650_institution_discovery.sql` adds the read-only catalogue search. All 12 registration, badge, catalog and privacy checks, the Vite build, and diff checks passed. Production is unchanged.

## Coordinated release — profile privacy and presentation

The existing profile shows earned badges and groups interests, spoken languages, and subjects on member cards. Profile privacy includes a control that keeps optional profile values saved privately while removing them from member cards, search, and recommendation matching. Existing discovery, friend-request, shared-room and Globe settings are preserved. Existing members retain their current optional-detail visibility. Optional banners were deferred.

Files include `src/members.jsx`, `src/members-api.js`, `src/members.css`, and the member regression tests. Migration `20261205185756_optional_profile_visibility.sql` updates the current owner write path and masks private fields before directory matching. All 16 focused member checks, the build, and diff checks passed. Production is unchanged.

## Coordinated release — validation and deployment status

The combined branch includes the latest main at `a2864aa` and the seven original Posts 2.0 commits. All 19 automated test files and the Vite build passed. Tests exercised the real Vercel image handler against isolated Supabase responses for eligibility, byte validation, storage readiness, private downloads, and secret-gated cleanup. Chromium checked Posts 2.0 at 1280px, 390px and 320px, and institution creation, editing and verification, CSV results, badge administration, Globe discovery and saved profile privacy at 1280px and 390px. The browser used isolated fixtures. No production users, schools, uploads, posts, or engagement were created.

The release uses its own daily Vercel cleanup route, `/api/post-image-cleanup`, which processes bounded batches. Vercel has a new production-only sensitive `CRON_SECRET`. Existing Supabase migration history was checked read-only. Hosted names show the December 5 privacy migrations are already applied under their hosted timestamps.

Pending additive migrations, in repository order:

1. `20261205180046_post_search.sql`
2. `20261205180325_ranked_post_feeds.sql`
3. `20261205180328_threaded_replies.sql`
4. `20261205180330_post_images.sql`
5. `20261205181454_post_feed_delivery.sql`
6. `20261205184645_manage_institutions.sql`
7. `20261205184648_member_badges.sql`
8. `20261205184650_institution_discovery.sql`
9. `20261205185756_optional_profile_visibility.sql`

Production deployment and these nine migrations are pending. Vercel needs the matching Supabase project's sensitive, server-only `SUPABASE_SECRET_KEY` (or the legacy `SUPABASE_SERVICE_ROLE_KEY`). The connected Supabase API exposes publishable keys only. Configure the matching variables for an isolated hosted preview if one is available, verify the image flows there, and apply only the new migrations in order before the combined merge. The production site and database schema remain unchanged.

## Interoom 2.1 — Invite Friends (2026-12-06)

Started from GitHub main `d3c1847` (PR #20). GitHub had no open pull requests at inspection. The nine 2.0 migrations in the preceding section are already present on hosted Supabase as `20261205191535` through `20261205191614`, matched by migration name. Do not replay those files against production.

Invite Friends is in the Members page and account dialog. New invitees can opt out during their existing email or Google registration. The code survives the same-tab Google redirect and is carried in email signup metadata. It grants no permissions. The transactional registration endpoint only attributes a first, recent signup to a pre-existing, non-blocked inviter. It enforces unique invitees and deduplicates confirmed Gmail aliases. The dashboard exposes only counts and considers referrals successful after human student verification. Admins can inspect platform totals. No leaderboard, badge, identity disclosure, or mandatory invitation was added.

Migration `20261206051256_member_invitations.sql` creates a private ledger and guarded RPCs. The focused Auth and isolated PostgreSQL registration tests, Vite build, and diff check passed. Hosted email and Google callbacks still require controlled-account smoke tests. No hosted writes or deployments were made.

## Interoom 2.1 — Institution expansion (2026-12-06)

Prepared `docs/data/interoom-2.1-institutions.csv` with 100 sourced campus candidates in 35 countries and territories. Forty-nine have proposed IB profile map points, and 51 need coordinates. The hosted catalog has no normalized name/kind/country matches. All 100 pass the existing server preview in isolated PostgreSQL, repeated imports are rejected, pending entries remain private, and individual approval exposes the expected Globe coordinates. The existing CSV parser tests passed. No migration or production import. See `docs/data/interoom-2.1-institutions.md` for the review steps and coordinate exceptions.

## Interoom 2.1 — Community polls (2026-12-06)

Posts and authorized Campus discussions can include a question, 2–6 unique answers, and a 1-hour to 7-day deadline. Supabase authorizes ballots against the parent post, stores one ballot per member, and publishes only aggregates after the viewer votes or the deadline passes. Votes can move while open. Polls use the existing post transaction, attachments, search, replies, reporting, and moderation. The feed includes poll state in its existing request.

Migration `20261206051921_community_polls.sql` adds RLS on the poll definitions, ballots, and totals. All 17 focused database and feed tests, the production build and diff check passed. The database tests include blocked users, Campus membership and leave checks, aggregate visibility, a changed vote, and an expired poll. Hosted staging remains pending.

## Interoom 2.1 — Study groups (2026-12-06)

Eligible members can search by name, description or subject, create public or approval-based groups, join, request access, and leave. Groups use the existing post feed, replies, bookmarks, polls, images and reporting tools. Group owners can review requests, pin and hide discussions, and close their group without deleting discussions. Group descriptions can be reported to admins through the existing queue. Membership details remain private, and approval, request, and discussion reply notifications go only to authorized recipients. The existing room namespace and permission checks also protect image retrieval, general-room activity, profile attribution and Campus separation.

Migration `20261206052226_study_groups.sql` adds private group and membership tables, scoped room admission, participant notifications, and group reporting through the existing moderation system. The 26 focused Campus, database, routing and notification checks, Vite build and diff check passed. The database checks cover admission, misuse of ordinary room membership, hidden posts and reported groups, block and leave behavior, pins, deep-link isolation, and access to image metadata. No hosted writes.

## Interoom 2.1 — Optional onboarding (2026-12-06)

Getting started retains the existing profile, Campus, members, and room actions. It now opens Invite Friends, the study group directory, and the Popular Posts feed. Popular links retain the selection after reload. The checklist remains optional and opens only after the existing required registration is complete. All 31 focused Auth and routing checks, the production build and diff check passed. No migration.

## Interoom 2.1 — Release verification (2026-12-06)

The branch was rechecked against current main `d3c1847`. All 162 tests passed with `node --test --test-isolation=none tests/*.test.js`, including existing messaging, notifications, Campus, student privacy, verification, image codec, upload/retrieval authorization, and cleanup tests. Vite production build and diff checks passed. Chromium with isolated Auth and REST responses exercised the welcome links, invitation entry and dashboard, group directory and membership, poll composition and voting at 1280px, 390px, and 320px. Those fixtures never connect to production.

Hosted Supabase migration history contains all 31 baseline migrations, some with different timestamps. The hosted definitions for the feed, Campus access, notification inbox, report functions, registration, and post publishing match their repository baseline. Stage only these new migrations, in order:

1. `20261206051256_member_invitations.sql`
2. `20261206051921_community_polls.sql`
3. `20261206052226_study_groups.sql`

They create new storage for the features, extend the type checks for notifications and reports, and replace functions while preserving existing arguments and paths. They contain no deletion, backfill, or rewrite of production records. The institution CSV is reviewed through the admin tools separately from schema migrations.

Vercel shows the current production deployment `dpl_F9A3Sw6U1MufJK1KebTeNH1jyDiu` as READY and assigned to `interoom.org` and `www.interoom.org`. It serves 2.0 from `d3c1847`. Production metadata confirms a private post-images bucket, one attached image with a matching stored object, and the registration, Campus and blocked-author guards. Anonymous image requests and unauthenticated cleanup returned 401. Isolated tests verified authorized image retrieval, failure for unauthorized viewers, orphan cleanup and retained report evidence. A controlled-account hosted upload, authorized private retrieval, and an authenticated cleanup run remain unverified.

Public production Auth settings show Google and email enabled and confirmation required. Live signup and recovery email delivery and the new Google referral redirect remain unverified. Public DNS still returned NXDOMAIN for the Resend DKIM and return-path records documented in `docs/auth-email-rollout.md`. Supabase has no existing staging branch and Vercel has no custom staging environment. Use an isolated hosted Supabase target to finish the 2.1 checks before applying production migrations or merging. The connected hosted checks were read-only and did not add accounts, posts, votes or institutions.

`LEGAL_AUDIT.md` still calls for an operator decision on age eligibility and safeguards, and an end-to-end account export and deletion process covering sessions, shared content, media, evidence and backups. These need separate review and approval. The update introduces no age collection or account deletion workflow.

## Interoom 2.2 — Replies, personalization and settings (2026-12-08)

Based on `main` at `78e6560`, the Interoom 2.1 release. Regular replies, nested replies, Campus and Study Group discussions accept up to three JPEG, PNG or WebP images. The existing private image pipeline provides previews, retryable uploads and a full-size viewer. Image-only replies work. Edits keep existing attachments until the author removes them. Scoped moderation can retrieve the image snapshot from the reported revision after the original is edited or deleted.

The header gear opens a reloadable Settings route. Appearance offers light, dark and system themes for guests and members. The browser stores theme and reduced motion choices and applies them before the first render. The Notifications section controls new in-app alerts by category without losing existing alerts. Privacy uses existing profile, Globe, messaging and block fields. Account & Security reads verified email and connected identities from Supabase Auth, reuses password recovery, and offers profile editing and sign-out. The export and deletion design is in [LEGAL_AUDIT.md](LEGAL_AUDIT.md#interoom-22-account-rights-design).

All 169 automated tests and the Vite production build passed. The migrations ran in isolated PostgreSQL with existing test fixtures. New checks cover atomic image publication and edits, nested replies, expired uploads, Campus and Study Group membership, blocks, hidden replies, evidence access, notification mutes and privacy ownership. Six Chromium scenarios verified settings navigation, theme and motion persistence, reply retries and editing, and desktop and mobile layout at 1280px, 390px and 320px. The browser used isolated Auth, REST and media fixtures and did not send real email. The owner’s earlier Resend recovery confirmation remains the hosted email evidence for this release.

Hosted migration history was compared read-only. All 34 baseline migrations are accounted for by name, including the original community migration, and 31 use different hosted timestamps. The existing bucket is private and has the server-only Storage policy. Stage only the following migrations in order:

1. `20261208163404_reply_images.sql`
2. `20261208163510_notification_preferences.sql`
3. `20261208163923_privacy_settings.sql`

The branch preserves the 100-school candidate CSV and review workflow. Production remains on 2.1. Before merging, verify the exact Vercel preview with an isolated Supabase target and controlled accounts, including Google and email sign-in, private image retrieval and scheduled cleanup. Apply the three reviewed migrations to production only after staging passes.

Draft PR #22 contains the coordinated release. Vercel marked the preview Ready for `3353b5f`. The protected Settings route and theme script returned HTTP 200. The preview image endpoint returned HTTP 503 because preview-scoped Supabase configuration is absent. Supabase reported that staging branch creation was declined. Its hosted migration history still ends at 2.1 and contains 34 migrations. The current production image endpoint returned HTTP 401 without an Interoom session. The draft remains open pending an isolated hosted backend and controlled-account verification. [Pull request](https://github.com/aegean-code/interoom/pull/22) · [Preview build](https://vercel.com/interoom/interoom/H5yhNZrjhXoqaWwQdGuo7jwaNG8W)

## Editorial motion and student experience — December 12, 2026

Based on PR #24 at `6e8fe74`. The starting build and all 175 existing tests passed. Hosted migration history now includes reply images, notification preferences, privacy settings, reputation and mini-profiles. The earlier 2.2 staging notes above are historical.

- Motion foundation and homepage. Shared CSS timing, preference and visibility handling, keyboard and pointer Globe entry, responsive masthead, and locally served Alegreya and Atkinson Hyperlegible Next variable fonts with their OFL licenses. Initial Chromium checks used intercepted local responses at 1366 and 390 pixels.
- Student Globe. Local flag-icons 7.8.0 assets, searchable lists with a clear action, country breadcrumbs, separate world and reset controls, and an interruptible orthographic camera. Selecting a visible campus preserves magnification. In the local browser Austria and Vienna moved the camera, then the overlapping Danube marker was highlighted without another flight. Existing country and school visibility rules remain server-side.
- Mini-profiles. One guarded response now includes roles and action availability. A native dialog anchors beside a trigger when space permits and uses a sheet on small screens. The migration extends the existing private function and adds an insert-only restrictive policy against self-likes. It preserves existing rows and all prior policies. The local member and notification suites passed 28 checks, plus 21 Campus and mini-profile checks. In Chromium, post, directory and message triggers restored focus on Escape at 1366, 390 and 320 pixels.
- Discussions and messages. Scoped entrances follow successful publishes, likes and sends. Collapsing a reply tree disables it immediately and releases its data listeners after the transition. Image tiles reserve space and expose loading and retry states. The local 390px test exercised likes, bookmarks, attachment viewing, replies, image selection, posting and private message feedback with intercepted requests.
- Reputation and directory. Server totals remain authoritative. The member’s own tier animates only when a new high crosses a threshold during that view. Likes remain reversible, each worth two points on another member’s eligible post. Replies lack an independent helpfulness signal, so contribution counts stay visible without volume rewards. Three pending school locations were checked against IB maps and school addresses in [the review notes](docs/data/interoom-2.1-institutions.md). Publication remains an admin action.
- Performance and accessibility. Members, Settings, institution administration and Analytics now load on demand. With the same isolated Supabase configuration the entry script decreased from 738.44 KB (208.37 KB gzip) to about 693 KB (197 KB gzip). An optimized browser test uncovered Vite serializing 760ms as .76s. The camera now understands both units. At 320px the directory search gets its own row. Control labels include visible actions and counts.
- Slower-device checks exposed a layout jump during account resolution and competition between the detailed map and camera paint. The homepage now retains its public masthead, the feed reserves its first discussion, and the atlas culls offscreen polygons and defers the regional decode until input settles. New [browser scripts](tests/browser/README.md) exercise the optimized app with local-only authentication and media fixtures.
- The optimized comparison at 390px exposed extra space below the scaled Globe after separating its graphic from the accessible button. Constrained its containing block on phones and added a browser assertion for the distance between the Globe and its pause control.
- Release evidence for [PR #25](https://github.com/aegean-code/interoom/pull/25). The production build and 183 automated tests passed with zero failures or skips. All four local Chromium scripts passed. The 16 axe scans had no detected violations. The controlled 390px sample at 4× CPU slowdown had median LCP 1.368 seconds and CLS 0.015. The protected preview served Home, Globe, Settings, preferences and a local flag. Its private image endpoint returned 503 because the server credential is production-only. [Comparisons, recording and test limitations](docs/experience/README.md) · [Learning guide](docs/experience/learning.md)

## Ask the World spotlight and shareable discussions — December 15, 2026

- A single admin-curated homepage spotlight now points to an existing unmoderated public-room post. It does not create a second feed, add fake questions, or expose private Campus/Study Group activity. Anyone without membership sees a sign-in invitation, and valid members follow the existing post link to participate.
- Public post cards have a Share action with native sharing and clipboard fallback. Production links canonicalize to `www.interoom.org` and retain the post/room deep link. Previews preserve their current host.
- The one-row `public.world_question_feature` table has RLS and read access gated by existing post visibility; the reader RPC is `SECURITY INVOKER`. Only a registered community admin can choose or remove the feature through a guarded private writer.
- New SQL: `supabase/migrations/20261215175500_world_question_feature.sql`. Focused tests: `tests/world-question.test.js`, `tests/sharing.test.js`. Operator instructions: `docs/ASK_THE_WORLD.md`.
- No admin-selected feature was seeded during rollout; it must reference a real public post selected by an admin. Live multi-account UI checks and complete automated test execution must not be claimed until actually performed.
