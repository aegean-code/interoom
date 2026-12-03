import React, { useEffect, useState } from 'react';
import { supabase } from './community';
import './analytics.css';

const dayMs = 86_400_000;
const maxDays = 366;
const countFormat = new Intl.NumberFormat();
const rateFormat = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });
const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const dayString = timestamp => new Date(timestamp).toISOString().slice(0, 10);
const dayLabel = day => dateFormat.format(new Date(`${day}T00:00:00Z`));

const totalMetrics = [
  ['registered_users', 'Registered users'], ['verified_students', 'Verified students'],
  ['posts', 'Total posts'], ['countries_represented', 'Countries represented'], ['pending_reports', 'Pending reports'],
];
const activityMetrics = [
  ['daily_active_users', 'Daily active users'], ['weekly_active_users', 'Weekly active users'],
  ['monthly_active_users', 'Monthly active users'], ['active_conversations', 'Active private conversations'],
];
const dailyMetrics = {
  active_users: 'Active users', posts: 'Posts', private_messages: 'Private messages', room_messages: 'Room messages',
  friend_requests: 'Friend requests sent', friend_acceptances: 'Friend requests accepted', verification_requests: 'Student verification requests',
};

function Metric({ label, value, detail }) {
  return <div className="analytics-metric">
    <dt>{label}</dt><dd>{typeof value === 'number' ? countFormat.format(value) : value}</dd>
    {detail && <dd className="analytics-metric-detail">{detail}</dd>}
  </div>;
}

function DailyChart({ days, metric, label, growth = false }) {
  const values = days.map(day => day[metric]);
  const maximum = Math.max(0, ...values);
  const total = values.reduce((sum, count) => sum + count, 0);
  return <>
    {growth && <p className="analytics-chart-total">{countFormat.format(total)} in the selected range</p>}
    {maximum > 0 ? <div aria-hidden="true" className="analytics-chart">
      <div className="analytics-scale"><span>{countFormat.format(maximum)}</span><span>0</span></div>
      <div className={`analytics-bars${growth ? ' analytics-growth' : ''}`} style={{ '--analytics-days': days.length }}>
        {days.map((day, i) => <span key={day.day} style={{ height: `${100 * values[i] / maximum}%` }} />)}
      </div>
      <div className="analytics-chart-dates">
        <time dateTime={days[0].day}>{dayLabel(days[0].day)}</time>
        {days.length > 1 && <time dateTime={days.at(-1).day}>{dayLabel(days.at(-1).day)}</time>}
      </div>
    </div> : <p className="analytics-note">No {label.toLowerCase()} in this date range.</p>}
    {days.length > 0 && <details className="analytics-data">
      <summary>View daily counts</summary>
      <table><caption className="sr-only">{label} by day</caption><thead><tr><th scope="col">Date (UTC)</th><th scope="col">{label}</th></tr></thead>
        <tbody>{days.map((day, i) => <tr key={day.day}><th scope="row"><time dateTime={day.day}>{dayLabel(day.day)}</time></th><td>{countFormat.format(values[i])}</td></tr>)}</tbody>
      </table>
    </details>}
  </>;
}

function RankedList({ rows, labelKey, countKey, empty }) {
  if (!rows.length) return <p className="analytics-note">{empty}</p>;
  const maximum = Math.max(1, ...rows.map(row => row[countKey]));
  return <ul className="analytics-ranked">
    {rows.map((row, i) => <li key={`${row[labelKey]}-${i}`}>
      <span>{row[labelKey]}</span><strong>{countFormat.format(row[countKey])}</strong>
      <div aria-hidden="true"><span style={{ width: `${100 * row[countKey] / maximum}%` }} /></div>
    </li>)}
  </ul>;
}

function AnalyticsResults({ data, endDay, metric, onMetricChange }) {
  const { totals, activity, retention, days, countries, rooms, tracking_start } = data;
  const { eligible_users: eligible, returned_users: returned } = retention;
  return <div className="analytics-results">
    <section>
      <h2>Current totals</h2>
      <dl className="analytics-kpis">{totalMetrics.map(([key, label]) => <Metric key={key} label={label} value={totals[key]} />)}</dl>
    </section>
    <section>
      <h2>Activity and retention</h2>
      <dl className="analytics-kpis">
        {activityMetrics.map(([key, label]) => <Metric key={key} label={label} value={activity[key]} />)}
        <Metric label="7-day retention" value={eligible ? rateFormat.format(returned / eligible) : '—'}
          detail={eligible ? `${countFormat.format(returned)} of ${countFormat.format(eligible)} returned` : 'No accounts with 7 days of follow-up'} />
      </dl>
      <p className="analytics-note">Active-user counts cover the 1, 7 and 30 days ending {dayLabel(endDay)}. They include recorded interactions{tracking_start ? ` and signed-in visits since ${dayLabel(tracking_start)}` : ' and signed-in visits since visit tracking began'}. Retention measures whether new accounts returned in the seven days after registration.</p>
    </section>
    <div className="analytics-panels">
      <section className="analytics-panel"><h2>New registrations</h2><DailyChart days={days} metric="registrations" label="Registrations" growth /></section>
      <section className="analytics-panel">
        <h2>Daily activity</h2>
        <label className="analytics-series">Metric<select value={metric} onChange={event => onMetricChange(event.target.value)}>
          {Object.entries(dailyMetrics).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        <DailyChart days={days} metric={metric} label={dailyMetrics[metric]} />
      </section>
      <section className="analytics-panel">
        <h2>Country distribution</h2>
        <p className="analytics-note">Based on current profiles. Countries with fewer than three members are grouped.</p>
        <RankedList rows={countries} labelKey="country" countKey="members" empty="No countries recorded yet." />
      </section>
      <section className="analytics-panel">
        <h2>Most active chatrooms</h2><p className="analytics-note">Room messages in the selected range.</p>
        <RankedList rows={rooms} labelKey="name" countKey="messages" empty="No room messages in this date range." />
      </section>
    </div>
  </div>;
}

export function AdminAnalytics() {
  const [range, setRange] = useState(() => ({ start: dayString(Date.now() - 29 * dayMs), end: dayString(Date.now()) }));
  const [draft, setDraft] = useState(range);
  const [result, setResult] = useState(null);
  const [rangeError, setRangeError] = useState('');
  const [metric, setMetric] = useState('active_users');

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        if (!supabase) throw new Error('Connection unavailable');
        const { data, error } = await supabase.rpc('admin_analytics', { start_day: range.start, end_day: range.end }).abortSignal(controller.signal);
        if (error || !data) throw error || new Error('Missing analytics');
        if (!controller.signal.aborted) setResult({ range, data });
      } catch (error) {
        if (!controller.signal.aborted) setResult({ range, error: error?.code === '42501' ? 'Administrator access is required to view analytics.' : 'Couldn’t load analytics. Apply the date range to try again.' });
      }
    }
    load();
    return () => controller.abort();
  }, [range]);

  function applyRange(event) {
    event.preventDefault();
    const span = (Date.parse(draft.end) - Date.parse(draft.start)) / dayMs + 1;
    if (!(span >= 1 && span <= maxDays)) {
      setRangeError(`Choose an end date on or after the start date, within ${maxDays} days.`);
      return;
    }
    setRangeError('');
    setRange({ ...draft });
  }

  const visible = result?.range === range ? result : null;
  return <section className="analytics" aria-label="Analytics">
    <div className="page-intro"><h1>Analytics</h1></div>
    <form className="analytics-range" aria-label="Analytics date range" onSubmit={applyRange}>
      <label>Start date<input type="date" max={dayString(Date.now())} value={draft.start} required onChange={event => setDraft({ ...draft, start: event.target.value })} /></label>
      <label>End date<input type="date" max={dayString(Date.now())} value={draft.end} required onChange={event => setDraft({ ...draft, end: event.target.value })} /></label>
      <button className="primary">Apply range</button>
      <p className="analytics-note">Dates are inclusive and use UTC.</p>
      {rangeError && <p className="error" role="alert">{rangeError}</p>}
    </form>
    {!visible && <p className="state" role="status">Loading analytics…</p>}
    {visible?.error && <p className="error" role="alert">{visible.error}</p>}
    {visible?.data && <AnalyticsResults data={visible.data} endDay={range.end} metric={metric} onMetricChange={setMetric} />}
  </section>;
}
