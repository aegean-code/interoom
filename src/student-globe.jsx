import React, { useEffect, useState } from 'react';
import { ArrowRight, Globe2, MapPin, Search, X } from 'lucide-react';
import { GlobeMap } from './globe-map';
import { membersApi } from './members';
import './student-globe.css';

const noCountries = [];
const countFormat = new Intl.NumberFormat();
const searchable = value => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

function studentCount(count) {
  return `${countFormat.format(count)} ${count === 1 ? 'student' : 'students'}`;
}

export default function GlobePage({ eligible, loading, selectedCode, onSelect, signIn, openMembers, api = membersApi }) {
  const [data, setData] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!eligible) return;
    let active = true;
    let request = 0;
    async function load() {
      const version = ++request;
      try {
        const countries = await api.countries();
        if (active && version === request) setData({ countries });
      } catch {
        if (active && version === request) setData({ error: true });
      }
    }
    load();
    const refresh = () => { if (!document.hidden) load(); };
    window.addEventListener('focus', refresh);
    const timer = window.setInterval(refresh, 30_000);
    return () => {
      active = false;
      window.removeEventListener('focus', refresh);
      window.clearInterval(timer);
    };
  }, [api, eligible, attempt]);

  const countries = eligible && data?.countries ? data.countries : noCountries;
  const selected = countries.find(country => country.code === selectedCode);
  const term = searchable(query.trim());
  const filtered = countries.filter(country => searchable(country.label).includes(term) || country.code.toLowerCase() === term);
  const total = countries.reduce((sum, country) => sum + country.count, 0);
  const ready = eligible && Boolean(data?.countries);

  return <section className="student-globe" aria-labelledby="student-globe-title">
    <header className="student-globe-heading">
      <div>
        <h1 id="student-globe-title">Student Globe</h1>
        <p>Explore the countries Interoom students share on their profiles.</p>
      </div>
      {ready && <dl className="globe-counts">
        <div><dt>Countries</dt><dd>{countFormat.format(countries.length)}</dd></div>
        <div><dt>Students on the globe</dt><dd>{countFormat.format(total)}</dd></div>
      </dl>}
    </header>

    <div className="student-globe-layout">
      <figure className="globe-atlas">
        <GlobeMap countries={countries} selectedCode={selected?.code} onSelect={onSelect} />
        <figcaption className="globe-atlas-caption">
          <span>Drag to rotate</span>
          {countries.length > 0 && <span className="globe-legend"><i aria-hidden="true" /> Countries with students</span>}
        </figcaption>
      </figure>

      <div className="globe-country-panel">
        {loading || (eligible && !data) ? (
          <p className="globe-panel-state" role="status">Loading student countries…</p>
        ) : !eligible ? (
          <div className="globe-panel-state">
            <Globe2 size={32} strokeWidth={1.4} aria-hidden="true" />
            <h2>Meet students around the world</h2>
            <p>Sign in with a confirmed email and complete your profile to see countries shared by other students.</p>
            <button className="primary" type="button" onClick={signIn}>Sign in or complete profile <ArrowRight size={16} /></button>
          </div>
        ) : data.error ? (
          <div className="globe-panel-state" role="alert">
            <h2>Couldn’t load countries</h2>
            <button className="account" type="button" onClick={() => { setData(null); setAttempt(value => value + 1); }}>Try again</button>
          </div>
        ) : countries.length === 0 ? (
          <div className="globe-panel-state">
            <MapPin size={30} strokeWidth={1.4} aria-hidden="true" />
            <h2>No countries to show yet</h2>
            <p>Countries appear as discoverable members add them to their profiles.</p>
            <button className="account" type="button" onClick={() => openMembers(null)}>Browse members <ArrowRight size={16} /></button>
          </div>
        ) : (
          <>
            <header className="globe-country-heading">
              <h2>Countries</h2>
              <label className="globe-search">
                <Search size={17} aria-hidden="true" />
                <input type="search" aria-label="Search countries" placeholder="Search countries" value={query} onChange={event => setQuery(event.target.value)} />
              </label>
            </header>

            {filtered.length > 0 ? <ul className="globe-countries" aria-label="Countries with students">
              {filtered.map(country => <li key={country.code}>
                <button type="button" aria-pressed={selectedCode === country.code} onClick={() => onSelect(country.code)}>
                  <span>{country.label}</span>
                  <span>{studentCount(country.count)}</span>
                </button>
              </li>)}
            </ul> : <p className="globe-no-results" role="status">No matching countries.</p>}

            {selected && <div className="globe-selection">
              <div className="globe-selection-heading">
                <div aria-live="polite"><h3>{selected.label}</h3><p>{studentCount(selected.count)}</p></div>
                <button className="icon-button" type="button" aria-label="Clear country selection" onClick={() => onSelect(null)}><X size={18} /></button>
              </div>
              <button className="primary" type="button" onClick={() => openMembers(selected.code)}>Browse students <ArrowRight size={16} /></button>
            </div>}
          </>
        )}
      </div>
    </div>
  </section>;
}
