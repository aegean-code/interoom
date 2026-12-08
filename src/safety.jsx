import React from 'react';

const pages = [
  ['guidelines', 'Community Guidelines'],
  ['reporting', 'Safety and content reporting'],
  ['privacy-controls', 'Privacy controls'],
];

export const isHelpView = view => pages.some(([id]) => id === view);

export function HelpLinks({ registration = false }) {
  return <nav className="help-links" aria-label={registration ? 'Before you register' : 'Community help'}>
    {pages.map(([id, title]) => <a key={id} href={`/?view=${id}`}
      target={registration ? '_blank' : undefined} rel={registration ? 'noopener' : undefined}>
      {title}{registration && <span className="sr-only"> (opens in a new tab)</span>}
    </a>)}
  </nav>;
}

export function HelpPage({ view }) {
  return <article className="help-page page-intro">
    <h1>{pages.find(([id]) => id === view)?.[1]}</h1>
    {view === 'guidelines' ? <>
      <p>Interoom is a place for students to discuss school, moving abroad, and student life.</p>
      <h2>Respect other students</h2>
      <p>Treat people with respect. Harassment, threats, hate, impersonation, scams, sexual exploitation, and grooming are prohibited. Respect someone’s decision to stop talking or block you.</p>
      <h2>Keep personal information private</h2>
      <p>Keep home addresses, contact details, school timetables, and live locations out of posts and messages. Ask before sharing someone else’s information. Share only material you have permission to use.</p>
      <h2>Report harmful behavior</h2>
      <p>Use the flag on a post, reply or room message, or use Report on a private message or member card. Interoom reviewers can review reports and hide community content. <a href="/?view=reporting">See how to report a concern</a>.</p>
    </> : view === 'reporting' ? <>
      <h2>Report a post, reply, room message, private message or member</h2>
      <p>Sign in and use the flag or Report control. Say what happened and why it concerns you. For a copyright concern, identify the work, explain why the use is unauthorized and identify the relevant post or message. Keep identity documents, home addresses and unrelated private messages out of the report.</p>
      <p>Interoom’s review team receives reports. A private message report includes a copy of the message you report. For a campus discussion, authorized campus moderators can review reports from that campus.</p>
      <h2>Block contact</h2>
      <p>Open the private conversation and use Block to stop new private messages. Use Unblock in the same conversation if you want to allow messages again.</p>
      <h2>Get help if someone is in immediate danger</h2>
      <p>Contact your local emergency services or tell a trusted adult. You can also use the in-app report tool to flag the behavior for the Interoom team.</p>
    </> : <>
      <h2>Manage what you share</h2>
      <p>Open your account profile to edit your display name, username, school or photo. In Privacy settings, you can manage discoverability and new friend requests. Existing friends and pending requests can still see your member card, and your name can still appear with your posts.</p>
      <p>Use <a href="/?view=settings&amp;section=privacy">Privacy settings</a> to manage profile details, Student Globe sharing, new conversations, online status and blocked members.</p>
      <h2>Remove content or change account details</h2>
      <p>Use the delete control on your own community posts, replies and messages, and the remove-photo control in your account profile. Request a password reset link in <a href="/?view=settings&amp;section=account">Account &amp; Security</a> or from the sign-in form.</p>
    </>}
  </article>;
}
