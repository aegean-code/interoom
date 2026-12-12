# How a click travels through Interoom

Start with a member’s name on a post. React records which profile you selected, Supabase decides what you may see, and CSS animates the result. Close the profile and focus goes back to the same name. These three jobs are deliberately separate.

## 1. The homepage and motion

In [main.jsx](../../src/main.jsx), `OrbitalGlobe` holds a local `paused` value. Clicking the pause button reverses that value. The component combines it with the visibility result from [motion.js](../../src/motion.js). An IntersectionObserver notices when the artwork leaves the screen. That pauses the continuous animation and preserves its position.

[preferences.js](../../public/preferences.js) reads the theme and motion cookies before React mounts. [motion.css](../../src/motion.css) defines shared times and curves. Either the system preference or Interoom’s own setting stops nonessential CSS motion. JavaScript asks `motionAllowed()` before moving the camera. The hero is interactive on its first frame. No network request is needed to change a motion preference.

Alegreya and Atkinson Hyperlegible Next load from [fonts.css](../../src/fonts.css). [style.css](../../src/style.css) controls the reading measure, header and phone layout. Hovering or focusing the Globe can preload its code. `React.lazy` defers less common screens, including Settings and the admin tools in [trust.jsx](../../src/trust.jsx).

## 2. Countries, cities and campuses

[student-globe.jsx](../../src/student-globe.jsx) keeps the selected place in the URL. `select()` changes the route, so Back and breadcrumbs work together. `useGlobeData()` asks the shared [members client](../../src/members-client.js) for the eligible country list and then the selected country’s cities. Supabase applies the existing privacy thresholds. The client draws only returned locations. Flags come from [local licensed assets](../../public/flags/LICENSE.txt).

[use-globe-camera.js](../../src/use-globe-camera.js) stores each displayed view in React state. A ref remembers the active animation between renders. Each frame calls `cameraFrame()` in [globe-camera.js](../../src/globe-camera.js). It calculates the shorter turn and changes zoom gradually. `interrupt()` cancels the next frame as soon as a gesture takes over. [globe-map.jsx](../../src/globe-map.jsx) projects coordinates onto a canvas. Nearby pins open a choice of campuses. A campus already in view gets a ring without another flight.

## 3. Opening and protecting a profile

Posts and Study Group authors in [main.jsx](../../src/main.jsx), [Members](../../src/members.jsx), [Campus](../../src/campus.jsx) and [Messages](../../src/messaging.jsx) share one profile dialog. The launcher remembers the viewer, target and triggering button. The native dialog keeps keyboard focus inside. Desktop placement depends on the space beside that button. On a phone [member-mini-profile.css](../../src/member-mini-profile.css) positions a sheet at the bottom.

[MemberMiniProfile](../../src/member-mini-profile.jsx) calls `member_mini_profile`, a PostgreSQL function reached through Supabase’s remote procedure call (RPC) interface. The [migration](../../supabase/migrations/20261212153001_member_preview_actions.sql) checks membership, visibility and blocks before returning the viewer’s available actions, badges, eligible details, totals and up to three public discussions. A failed recheck replaces the card with an unavailable message. [MemberActions](../../src/member-actions.jsx) sends friend and message actions through the existing server-checked APIs. Hiding a button alone could never enforce permission.

## 4. Discussions, images and messages

[async-ui.jsx](../../src/async-ui.jsx) separates reading from writing. `useResource` cancels superseded reads. `useAction` guards a pending write against double submission. `useConfirmation` remembers a successful local action briefly. `Post` compares its ID with the newly published ID, so a background refresh leaves existing discussions still.

[Disclosure](../../src/disclosure.jsx) makes a closing reply tree inert immediately. It releases the contents when the transition ends, or immediately when motion is off. [post-images.jsx](../../src/post-images.jsx) reserves image space and keeps retry controls available. [messaging.jsx](../../src/messaging.jsx) marks a confirmed outgoing message by its ID. The existing message nonce identifies a retry of the same send.

## 5. Contributions and tiers

The [score query](../../supabase/migrations/20261212131500_member_reputation.sql) counts distinct pairs of eligible post and peer. A like is worth two points and an unlike removes them. The new policy adds a condition to the existing row level security (RLS) checks on inserts. The browser cannot set a score. The server excludes self-likes, moderated posts and private discussions.

[reputation.js](../../src/reputation.js) maps a score to a tier. [ReputationStats](../../src/reputation.jsx) remembers the previous and highest observed score while mounted. The first reading sets a baseline. Going from 8 to 10 earns Silver. Moving back through 8 to 10 in the same view does not replay the award. Replies have a public count. They lack an independent vote for helpfulness, so awarding points per reply would reward volume.

## Four local exercises

1. **CSS.** Change `--motion-hover` from 170ms to 200ms. Try the same button with Reduce motion enabled. Restore the token afterwards.
2. **JavaScript.** Predict what `reputationChange(38, 38, 40)` returns. Check the prediction with a test in [reputation.test.js](../../tests/reputation.test.js) and run `node --test tests/reputation.test.js`.
3. **React.** In `PlaceList`, display the number of matching places while the search field has text. Derive it from `filtered.length` so clearing the search updates both the list and the number.
4. **SQL.** Run the read-only example below in a local database. Predict the score, then remove `distinct` and compare. Explain why counting the repeated pair twice would be a bug.

```sql
with likes(post_id, peer_id) as (values (1, 4), (1, 4), (1, 7), (2, 4))
select 2 * count(distinct (post_id, peer_id)) as points from likes;
```

[See the comparisons, recording and verification notes](README.md)
