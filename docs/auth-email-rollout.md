# Authentication email delivery

## Production check — 6 December 2026

The live site serves Interoom 2.1 from `main` commit `78e6560` on Vercel deployment `dpl_AxBfpTAjUqCYszMjtrHcDXXVWN3y` in the READY state. Supabase project `evyqadbtwefuwmeeaaph` reports that email signup and Google sign-in are enabled and that email confirmation is required. The signup, verification, recovery, and Google callback screens loaded in Chromium. Synthetic callback errors showed safe recovery instructions. These checks establish the public routes and UI behavior. The current redirect allowlist, configured SMTP transport and rate limits still require dashboard access.

The public `interoom.org` DNS zone uses GoDaddy nameservers `ns61.domaincontrol.com` and `ns62.domaincontrol.com`. Public lookups returned NXDOMAIN for `resend._domainkey.auth.interoom.org` TXT and for both `send.auth.interoom.org` TXT and MX. Resend requires account sign-in to see its current DKIM value, return-path host, SPF value, and MX destination and priority. GoDaddy requires sign-in to update the existing zone. The last documented Resend verification failed and the current verification status requires confirmation in Resend.

A review of the recent Supabase Auth logs found no email rate-limit or SMTP indicators in the queried 24-hour window. The November production 429s remain documented below. Production email delivery, confirmation, resend, recovery, and the Interoom 2.1 Google referral callback still require controlled-account checks. Production DNS and Auth settings were untouched during this check.

To resume, open **Resend → Domains → auth.interoom.org** and **GoDaddy → interoom.org → DNS** using the owning accounts. Compare the exact three provider records against the zone, add the required entries, recheck public DNS, and verify the domain from Resend. After Resend confirms verification, use the domain-scoped sending credential in the existing Supabase project's **Authentication → Emails → SMTP Settings**. Enter the credential directly in the protected settings. Then confirm the exact production callbacks in **URL Configuration**, check the email quota and resend interval, and use the designated test inboxes for the checklist below.

## Status

Prepared against the existing Interoom repository and Supabase project. This change does not require database migrations or account rewrites. Google sign-in and the authentication UI can be released independently of the still-pending SMTP transport change.

On 25 November 2026, production Auth logs still showed HTTP 429 responses with `over_email_send_rate_limit`, and custom SMTP remained disabled. The Resend sending domain `auth.interoom.org` was pending DNS verification. No SMTP key has been created or installed. The frontend changes do not by themselves remove Supabase's email sending quota.

On 26 November 2026, Resend reported that all three required DNS records were missing and verification had failed. Registrar sign-in had not completed, so the DNS records remain unchanged. Add the current records shown by Resend, then restart verification; retrying verification before the records exist will not fix delivery.

On 26 November 2026, the owner configured Google's OAuth credentials in Supabase and the public Auth settings confirmed Google enabled. The exact production callback `https://www.interoom.org/?auth=google` is allowlisted. PR #4 was deployed as `f1725ac`. A production Google OAuth test authenticated the owner's existing account, preserved its profile and admin access, returned to `https://www.interoom.org/`, removed callback parameters, and remained signed in after a full page refresh. The new screen offers Google or email, with existing email login, registration and recovery behind the email choice. Resend email delivery is still unfinished.

On 2 December 2026, public DNS still returned NXDOMAIN for the sending domain's DKIM (`resend._domainkey.auth.interoom.org`) and return path (`send.auth.interoom.org` TXT and MX). The `interoom.org` DNS zone uses GoDaddy nameservers. The Resend dashboard requires sign-in to view the current account-specific record values. Production Supabase public settings confirmed email signup and Google are enabled, with email confirmation required. Both production callback pages returned HTTP 200. No production settings changed and no live email was sent. All 19 focused Auth tests passed.

In **Resend → Domains → auth.interoom.org**, use **Auto Configure** with GoDaddy if available, or copy the exact DKIM TXT, SPF TXT and feedback MX records from Resend into GoDaddy. In the `interoom.org` zone, the corresponding relative names are normally `resend._domainkey.auth` and `send.auth`. Confirm the names, values and MX priority against Resend before saving. Leave the website records and any existing mail records in place. Choose **Verify DNS Records** once the new records resolve publicly.

On 3 December 2026 (Asia/Bishkek), GoDaddy still hosted the zone and all three public DNS lookups returned NXDOMAIN. The production recovery and Google callback pages both responded with HTTP 200. Account-specific Resend values still require dashboard access. No SMTP settings changed and live verification, resend and recovery delivery remain untested.

## Integration

Use Resend as Supabase Auth's custom SMTP provider. Supabase continues to generate and verify confirmation and recovery links, maintain passwords and sessions, and enforce its existing access controls. Do not add a browser-side Resend SDK or an unauthenticated send-email endpoint.

After signing into Resend, verify a sending domain owned by Interoom using the exact DNS records Resend provides. Confirm the sender address belongs to that verified domain. Disable email link tracking so authentication URLs are not rewritten. Do not replace existing website, MX, or unrelated DNS records.

Configure the existing project's **Authentication → Emails → SMTP Settings**:

| Setting | Value |
| --- | --- |
| Custom SMTP | Enabled only once the domain and credentials are ready |
| Sender name | Interoom |
| Sender email | `noreply@auth.interoom.org`, after that sending domain is verified |
| Host | `smtp.resend.com` |
| Port | `465` |
| Username | `resend` |
| Password | Resend API key with sending access for the verified domain |

Store the API key only in Supabase's SMTP password field. Never add it to a `VITE_*` variable, repository, test fixture, log, or frontend bundle. Do not disable email confirmation to avoid limits.

Check **Authentication → Rate Limits** after enabling SMTP. Start with a bounded hourly email allowance supported by the actual Resend plan (Supabase documents an initial custom-SMTP limit of 30 emails/hour). Keep the minimum interval between emails at 60 seconds. Adjust only the email quota as needed; do not remove sign-in or token verification protections. Resend's own daily/monthly limits still apply.

## Callback configuration

Observed on 20 November 2026:

- Site URL: `https://www.interoom.org`.
- Production redirects: `https://www.interoom.org/` and `https://www.interoom.org/?reset=1`.
- One existing protected preview origin is allowlisted.

The application preserves the initiating origin and uses `/?reset=1` for password recovery. Before live testing, allow the exact candidate preview origin and its recovery URL. If the SDK adds a PKCE flow query parameter, allow that query pattern only on the selected trusted origin. Do not allow every Vercel project or arbitrary domains. Room-subdomain activation remains a separate rollout.

Keep confirmation/recovery templates using Supabase's confirmation URL, including its token and callback handling. PKCE email links must be opened in the browser that requested them. Switching from Supabase's mail transport to Resend does not require replacing existing users or tokens.

## Google sign-in configuration

Create a Google OAuth **Web application** client for Interoom. Use `https://www.interoom.org` as an authorized JavaScript origin. Copy the exact callback URL from the existing Supabase project's Google provider settings into Google's authorized redirect URIs. The callback is the Supabase Auth `/auth/v1/callback` endpoint, not the website's homepage.

Store the client ID and client secret only in **Supabase Authentication → Sign In / Providers → Google**, then enable that provider. Never put the client secret in a `VITE_*` variable or source file. Configure the Google consent screen for the intended audience and publish it when ready for all users; a client restricted to test users is not a public rollout.

Add the exact application callback `https://www.interoom.org/?auth=google` to Supabase's redirect allowlist, along with the selected trusted preview origin's equivalent during testing. The application requests only `openid email profile`, uses PKCE, and prompts for account selection. It does not request mailbox or offline access. Existing identities remain managed by Supabase; do not manually merge or replace accounts.

Test new Google sign-in, returning sign-in, cancellation and callback expiry on the candidate preview. Verify that a member can finish their Interoom profile after Google sign-in and that existing email accounts and their content remain available. A failed callback must show a retry message even if an older valid session exists.

## Verification and release gate

Automated tests (`npm test`) use the installed Supabase SDK with a fake HTTP transport, so they send no real email and modify no production data. They cover request parameters and PKCE challenges for signup/reset/resend and Google OAuth, HTTP 429 propagation, concurrent/repeated submission suppression, cooldown persistence, safe error text, provider availability, failed initialization with an existing session, and callback cleanup. All 67 tests and the production build passed on 26 November 2026. Browser checks covered Google/email choices, email form and recovery navigation, cancelled Google callback handling, and the 390px mobile layout. The production Google callback was verified after that rollout. Real verification and recovery email delivery and callbacks still require a designated test inbox.

Before declaring the Resend email transport complete, carry out these checks with a designated test inbox/account (they do not block the separate Google/UI release):

1. Confirm the sending domain is verified and the SMTP key is restricted appropriately.
2. Verify delivery through Resend to the designated test inbox before routing production Auth mail through it.
3. Configure SMTP, confirm settings persisted, and confirm the Auth email rate allowance.
4. From the candidate preview, create the designated test account and receive its verification email. Open the newest link in the requesting browser; verify the account can sign in.
5. Exercise verification resend on an unconfirmed test account. Confirm it sends one message and the cooldown blocks immediate repeats.
6. Request a password reset for the test account, open the link in the requesting browser, and complete the password change. Verify the old password fails and the new password succeeds. Do not reset a real member's password.
7. Check an expired/used link and wrong credentials. Test 429s using the fake transport rather than exhausting the production quota.
8. Review Auth and Resend logs for delivery/429 errors; confirm normal existing-account sign-in still works.
9. Verify the production deployment and a production email-auth smoke test before declaring email delivery fixed. Leave accounts, messages, and database records intact.

If SMTP delivery fails, restore the previous email settings using the dashboard, understanding that the built-in service's restrictions return. Frontend rollback is the previous Vercel deployment. Neither rollback requires a database reset or migration.

## References

- [Supabase custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp)
- [Resend SMTP with Supabase](https://resend.com/docs/send-with-supabase-smtp)
- [Resend DNS setup for GoDaddy](https://resend.com/docs/knowledge-base/godaddy)
- [Supabase Auth rate limits](https://supabase.com/docs/guides/auth/rate-limits)
- [Supabase Auth errors](https://supabase.com/docs/guides/auth/debugging/error-codes)
- [Supabase Google sign-in](https://supabase.com/docs/guides/auth/social-sign-in/auth-google)
- [Google sign-in branding](https://developers.google.com/identity/branding-guidelines)
