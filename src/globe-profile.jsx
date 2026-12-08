import React, { useEffect, useId, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { memberError } from './members-api';

function cityLabel(city) {
  return city.region && city.region !== city.label ? `${city.label}, ${city.region}` : city.label;
}

function GlobeProfileEditor({ api, profile, campus, editBasic, manageCampus }) {
  const [saved, setSaved] = useState(profile);
  const [city, setCity] = useState(profile.city);
  const [shareSchool, setShareSchool] = useState(profile.share_school);
  const [query, setQuery] = useState('');
  const [lookup, setLookup] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const busy = useRef(false), searchInput = useRef(null);
  const searchId = useId();
  const term = query.trim();
  const matches = lookup?.term === term ? lookup : null;
  const school = saved.school?.trim();
  const dirty = city?.id !== saved.city?.id || shareSchool !== saved.share_school;

  useEffect(() => {
    if (!saved.country || term.length < 2) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const items = await api.searchCities(term);
        if (active) setLookup({ term, items });
      } catch {
        if (active) setLookup({ term, error: true });
      }
    }, 180);
    return () => { active = false; clearTimeout(timer); };
  }, [api, attempt, saved.country, term]);

  function selectCity(next) {
    if (next?.id !== city?.id) setShareSchool(false);
    setCity(next);
    setQuery('');
    setLookup(null);
    setNotice('');
    setError('');
    searchInput.current?.focus();
  }

  function applySettings(next) {
    setSaved(next);
    setCity(next.city);
    setShareSchool(next.share_school);
  }

  async function save(event) {
    event.preventDefault();
    if (busy.current || !dirty) return;
    busy.current = true;
    setPending(true);
    setError('');
    setNotice('');
    try {
      applySettings(await api.saveGlobeProfile(city?.id ?? null, shareSchool, shareSchool ? saved.school : null));
      setNotice('Globe settings saved.');
    } catch (error) {
      if (error?.code === '40001') {
        setShareSchool(false);
        try {
          applySettings(await api.globeProfile());
          setError('Your saved school changed. Review it before sharing.');
        } catch {
          setError('Your saved school changed. Reopen globe settings to load the latest school.');
        }
      } else {
        setError(memberError(error));
      }
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  if (!saved.country) return <>
    <p>Add or update the country on your profile to choose a city and share your school on the globe.</p>
    <button className="text-button" onClick={editBasic}>Edit country and school</button>
  </>;

  return <form className="dialog-form globe-profile-form" onSubmit={save}>
    <p>If member discovery is on, your selected city can contribute to group counts on the globe. Your country and school come from your profile.</p>
    <label htmlFor={searchId}>Search cities in {saved.country.label}
      <input id={searchId} ref={searchInput} type="search" value={query} maxLength={80} disabled={pending}
        onChange={event => setQuery(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} />
      <small>City is optional. Enter at least two characters and choose a result.</small>
    </label>
    {term.length >= 2 && (matches?.error ?
      <p className="error" role="alert">Couldn’t search cities. <button type="button" className="text-button" disabled={pending} onClick={() => { setLookup(null); setAttempt(attempt + 1); }}>Try again</button></p> :
      matches?.items?.length > 0 ? <ul className="globe-city-options" aria-label="City search results">
        {matches.items.map(item => <li key={item.id}>
          <button type="button" disabled={pending} onClick={() => selectCity(item)}>
            <strong>{item.label}</strong>{item.region && item.region !== item.label && <small>{item.region}</small>}
          </button>
        </li>)}
      </ul> : <p className="globe-profile-status" role="status">{matches ? 'No matching cities.' : 'Searching cities…'}</p>)}
    <div className="globe-city-selection">
      <span aria-live="polite">{city ? `Selected city · ${cityLabel(city)}` : 'No city selected.'}</span>
      {city && <button type="button" className="text-button" disabled={pending} onClick={() => selectCity(null)}>Remove city</button>}
    </div>
    {campus ? <div className="globe-profile-status">
      <p>{campus.name} · Campus sharing {campus.share_campus ? 'on' : 'off'}</p>
      <p>When you share a verified campus, the globe uses the campus city.</p>
      {!manageCampus && <button type="button" className="text-button" disabled={pending} onClick={editBasic}>Edit campus sharing</button>}
    </div> : school ? <label className="globe-school-setting">
      <input type="checkbox" checked={shareSchool} disabled={pending || !city} onChange={event => { setShareSchool(event.target.checked); setNotice(''); }} />
      <span>Include my school in group counts on the Student Globe <small>{city ? school : 'Choose a city to make this option available.'}</small></span>
    </label> : <p className="globe-profile-status">Add a school to your profile to share it on the globe.</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {notice && <p className="globe-profile-status" role="status">{notice}</p>}
    <div className="dialog-actions">
      <button className="primary" disabled={pending || !dirty}>{pending ? 'Saving…' : 'Save globe settings'}</button>
      <button type="button" className="text-button" disabled={pending} onClick={editBasic}>Edit country and school</button>
    </div>
  </form>;
}

export function GlobeProfile({ api, campus, editBasic, close, focusHeading, manageCampus = false }) {
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const heading = useRef(null);
  const headingId = useId();

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const profile = await api.globeProfile();
        if (active) setResult({ profile });
      } catch {
        if (active) setResult({ error: true });
      }
    }
    load();
    return () => { active = false; };
  }, [api, attempt]);

  useEffect(() => {
    if (focusHeading) heading.current?.focus();
  }, [focusHeading]);

  return <section className="member-profile-form globe-profile" aria-labelledby={headingId}>
    <div className="member-section-title">
      <h2 id={headingId} ref={heading} tabIndex={-1}>Your place on the globe</h2>
      {close && <button type="button" className="icon-button" aria-label="Close Student Globe settings" onClick={close}><X size={19} /></button>}
    </div>
    {result?.profile ? <GlobeProfileEditor api={api} profile={result.profile} campus={campus} editBasic={editBasic} manageCampus={manageCampus} /> : result?.error ?
      <p className="error" role="alert">Couldn’t load your globe settings. <button className="text-button" onClick={() => { setResult(null); setAttempt(attempt + 1); }}>Try again</button></p> :
      <p className="globe-profile-status" role="status">Loading globe settings…</p>}
  </section>;
}
