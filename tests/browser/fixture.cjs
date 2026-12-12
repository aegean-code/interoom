const { chromium } = require('playwright');
// Keep the origin local even when running against the optimized build.
const base = process.env.TEST_BUILD ? 'http://127.0.0.1:4173/' : 'http://127.0.0.1:5173/';
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const me = { id: id(1), name: 'Alex Lee', email_confirmed_at: '2026-11-11', username: 'alex' };
const person = {
  id: id(2),
  name: 'Lina Costa',
  username: 'linac',
  country: 'Brazil',
  bio: 'Architecture student from Recife, studying in Vienna. Always looking for a new building to sketch.',
  interests: 'Urban design, cycling, printmaking',
  languages: 'Portuguese, English',
  relationship: 'none',
  allow_requests: true,
  can_message: true,
};
const post = {
  id: id(3),
  author_id: person.id,
  profile: person,
  room_id: 'life-abroad',
  title: 'What made your new city feel like home?',
  body: 'For me it was finding a tiny bakery on my way to class. The owner finally knows my order. What was your moment?',
  created_at: '2026-12-11T11:00Z',
  replyCount: 1,
  reactionCount: 6,
  liked: false,
  saved: false,
};
const rep = { posts: 7, replies: 19, reputation: 26 };
const pages = { items: [], total: 0, unread_count: 0 };
const places = [
  {
    id: 1,
    label: 'Vienna',
    count: 0,
    coordinates: [16.37, 48.21],
    schools: [],
    campuses: [
      {
        id: id(4),
        kind: 'school',
        label: 'Danube International School',
        coordinates: [16.432922, 48.200745],
        count: 0,
      },
      {
        id: id(5),
        kind: 'school',
        label: 'AMADEUS International School Vienna',
        coordinates: [16.3180503, 48.2348207],
        count: 0,
      },
    ],
  },
  { id: 2, label: 'Linz', count: 0, coordinates: [14.28, 48.31], schools: [] },
];
const countries = [
  ['AT', 'Austria'],
  ['AU', 'Australia'],
  ['BE', 'Belgium'],
  ['BR', 'Brazil'],
  ['CA', 'Canada'],
  ['FR', 'France'],
  ['DE', 'Germany'],
  ['JP', 'Japan'],
  ['SG', 'Singapore'],
  ['US', 'United States'],
].map(([code, label]) => ({ code, label, count: 0 }));
const data = {
  profiles: [me],
  own_profile_school: '',
  registration_status: { complete: true },
  is_community_admin: false,
  dm_inbox: pages,
  notice_inbox: pages,
  post_feed_with_badges: [post],
  post_thread_with_badges: [
    {
      ...post,
      id: id(6),
      profile: me,
      author_id: me.id,
      body: 'My university’s film club. I met my flatmate there.',
    },
  ],
  social_globe_countries: countries,
  social_globe_places: places,
  member_badges: { [person.id]: ['verified_student', 'community_contributor'] },
  member_reputation: { [person.id]: rep, [me.id]: { posts: 1, replies: 2, reputation: 8 } },
  member_mini_profile: {
    ...person,
    badges: ['verified_student', 'community_contributor'],
    reputation: rep,
    recent_posts: [post],
  },
  social_directory: {
    items: [
      person,
      {
        ...person,
        name: 'Jun Park',
        id: id(7),
        username: 'junpark',
        country: 'South Korea',
        bio: 'Studying biology and learning to draw local birds.',
        interests: 'Biology, illustration',
        languages: 'Korean, English',
      },
    ],
    total: 2,
    own: me,
  },
  dm_start_conversation: id(8),
};
const launch = () => chromium.launch({ executablePath: process.env.CHROMIUM });
async function setup(
  browser,
  width = 1366,
  { guest = false, dark = false, reduce = false, system = false, overrides = {}, height = 900 } = {},
) {
  const context = await browser.newContext({
    viewport: { width, height },
    hasTouch: width < 660,
    isMobile: width < 660,
    reducedMotion: system ? 'reduce' : 'no-preference',
    colorScheme: dark ? 'dark' : 'light',
  });
  const session = {
    user: me,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    access_token: 'local.fixture.invalid',
    refresh_token: 'isolated',
  };
  const cookies = [];
  if (!guest)
    cookies.push({
      name: 'sb-fixture-auth-token',
      value: 'base64-' + Buffer.from(JSON.stringify(session)).toString('base64url'),
      url: base,
    });
  if (reduce) cookies.push({ name: 'interoom_motion', value: 'reduce', url: base });
  await context.addCookies(cookies);
  const p = await context.newPage();
  p.errors = [];
  p.requests = [];
  p.on('pageerror', (e) => {
    console.error(e);
    p.errors.push(e.message);
  });
  p.setDefaultTimeout(12000);
  await p.routeWebSocket('wss://fixture.invalid/**', () => {});
  await p.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === new URL(base).origin)
      return url.pathname.startsWith('/api/') ? route.abort() : route.continue();
    if (url.hostname !== 'fixture.invalid') return route.abort();
    const key = url.pathname.split('/').at(-1);
    p.requests.push(key);
    const value = key in overrides ? overrides[key] : (data[key] ?? []);
    return route.fulfill({ json: value, headers: { 'access-control-allow-origin': '*' } });
  });
  return p;
}
module.exports = { launch, setup, base, data, id };
