# Interoom in motion

[Watch the 15-second browser recording](motion.mp4) · [Read the code walkthrough](learning.md) · [Run the browser checks](../../tests/browser/README.md)

The recording follows a like, a profile opened from its author, and a trip from the homepage to Austria, Vienna and a campus, then back to the world. Download the MP4 if GitHub shows a file listing. All people, posts, scores and connections in the captures are local test fixtures. They never appeared on the live service.

## Before and after

Each pair shows PR #24 (`6e8fe74`) on the left and the new experience on the right. Both sessions use the same local data, viewport and theme. The older site’s external fonts and flags were replayed from locally cached copies. Open a picture to inspect the full size.

### The homepage at 390 pixels

The mobile header carries the name of the site. The welcome text leads into the discussion list, with separate links for General and the Globe.

![Mobile homepage before and after, with a more compact introduction and a discussion separated by a rule](home-390.webp)

[Desktop homepage](home-1366.webp)

### Student Globe

The atlas names its scope, groups its controls and pairs the map with a searchable index. On a phone the destinations sit below the map.

![Desktop Student Globe before and after, comparing the map, country flags and index](globe-1366.webp)

[Phone atlas](globe-390.webp)

### Member directory and profile

The directory gives each person a readable column. Profiles offer the actions available to the viewer and explain how reputation works. Escape returns to the triggering name or avatar.

![Phone profile before and after, with the new bottom sheet, available actions, roles and public contributions](profile-390.webp)

[Desktop profile](profile-1366.webp) · [Desktop directory](members-1366.webp) · [Phone directory](members-390.webp)

## Verification

- The baseline had 175 passing tests. The new build passed 183 with no skips. The SQL cases use local PostgreSQL through PGlite. The dependency audit reported zero known vulnerabilities.
- Optimized Chromium runs covered both motion preferences, pause, offscreen behavior, search, interrupted rotation, country and city selection, two overlapping campuses, World view, score changes and tier re-entry. Separate checks covered attachments, publishing, reply collapse, likes, bookmarks, message acknowledgments and lazy admin screens.
- The keyboard checks returned focus from Posts, Members, Campus, Study Groups and Direct Messages at 1366, 390 and 320 CSS pixels. They also checked loss of profile access on refresh.
- An axe-core 4.14.1 scan found zero violations for the WCAG 2.0/2.1 A and AA tags on eight states at 1366px in light mode and 320px in dark mode. The states were Home, Globe, Members, profile dialog, Settings, Study Groups, Messages and Campus. Automated scans cover a subset of accessibility requirements.
- Auth and media tests used intercepted requests. They do not establish delivery of real email, hosted OAuth, private Storage or two-device Realtime traffic. The protected Vercel preview serves the web app with branch-specific public Supabase configuration. The preview image function returns 503 without its production-only server secret.

### Performance on a simulated phone

Three fresh Chromium contexts used a 390 × 844 viewport, 4× CPU slowdown, local production assets and intercepted data. The median first contentful paint was 924 ms, largest contentful paint 1,368 ms and cumulative layout shift 0.015. The earlier build in this development session measured 0.163 layout shift before the loading layout was stabilized. Selecting Austria changed the map’s moving state after a median 107 ms and completed after 818 ms. Measurements describe the lab environment. Real devices and networks will differ.

| Compiled entry JavaScript | Size | Gzip |
| --- | ---: | ---: |
| PR #24 | 738.44 KB | 208.37 KB |
| Updated | 692.89 KB | 197.12 KB |

Both builds used the same isolated Supabase configuration. The entry sizes exclude separate on-demand modules, styles, fonts and image assets. The Student Globe loads separately. Its more detailed regional dataset is deferred until the camera settles.

## Security and scope

The [migration](../../supabase/migrations/20261212153001_member_preview_actions.sql) replaces the existing private read function without changing the public wrapper or its grants. A new restrictive INSERT policy prevents a reaction to one’s own post. No accounts, reactions or other rows are rewritten. The original moderation checks, location thresholds, invitation handling, email flow and image APIs remain in place.

The hosted security review flagged existing executable security-definer functions, disabled leaked-password protection and RLS tables without direct policies. The reviewed admin functions check the caller’s role, identity functions use the current user, the institution directory supplies public listings, and the RLS helper is an event trigger. The advisory counts and deployment checks are tracked in [PR #25](https://github.com/aegean-code/interoom/pull/25).

[Three school locations](../data/interoom-2.1-institutions.md) were cross-checked. Publication stays with the existing admin workflow. Banner uploads and pinned discussions would require new ownership and moderation controls. Ask the World would also require its own eligibility rules and privacy review. These features were deferred to keep the release testable.
