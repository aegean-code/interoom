# Ask the World — featured-discussion playbook

Ask the World is a homepage spotlight for **one existing public-room discussion**. It intentionally does not create separate answers, profiles, polls, votes, or country breakdowns. Everyone joins the ordinary post thread, so its existing reply, image, report, block and moderation controls remain in place.

## How to use it

1. Sign into Interoom with a registered **community admin** account.
2. Find or publish a genuine question in General, Culture Exchange, Life Abroad, Study Lounge, or University & Careers. Do not fabricate participation.
3. On the post, use **Feature in Ask the World**.
4. Open the main Posts homepage to see the spotlight. Members can join the original thread; others see a sign-in invitation.
5. To replace it, feature another public post. To clear it, use **Remove feature** on the homepage spotlight.
6. Share a public post using its **Share** button. Deep links use the canonical www.interoom.org host, even when copied from a room subdomain.

**Recommended first question** (create only if an admin decides it fits the community): "What's something students in another country might find surprising about your school?" This is a suggested prompt, not an existing user post.

## Privacy and safety

- The spotlight's only stored record is the selected post ID and admin audit metadata.
- The read API is `SECURITY INVOKER`, joins an existing public post, and depends on the existing post RLS. Blocked authors and unavailable posts are not disclosed by this component.
- The database writes are guarded by verified membership and `is_community_admin()`.
- Private Campus and Study Group rooms cannot be featured.
- Deleted posts remove the feature through a cascading foreign key. Moderated posts are hidden.
- Avoid country-level rankings or tiny country breakdowns: the current student population is too small to present them safely or meaningfully.

## Migration and verification

Source: `supabase/migrations/20261215175500_world_question_feature.sql`.

Checks: RLS enabled on `public.world_question_feature`, one SELECT policy, no anonymous execution grants on either API function, read function `SECURITY INVOKER`, and no initial featured content. Verify production readiness and run all repository tests before relying on authenticated browser flows.

Focused tests: `tests/world-question.test.js` and `tests/sharing.test.js`.

## Next improvements

- Let an admin schedule a chosen feature for a future date, with a simple calendar-based publishing workflow, only if a recurring editorial cadence actually develops.
- Build a light-weight event RSVP once the community has enough regular activity.
- Add opt-in summaries or discussion digests after consent, email delivery, unsubscribe, and retention are reviewed.
