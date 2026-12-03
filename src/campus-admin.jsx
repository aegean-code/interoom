import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Status, useAction, useResource } from './async-ui';
import { campusApi } from './campus-api';
import { supabase } from './community';
import { trustError } from './trust-api';

const countryNames = new Intl.DisplayNames(['en'], { type: 'region' });
async function request(name, args) {
  const result = await supabase.rpc(name, args);
  if (result.error) throw result.error;
  return result.data;
}

function CampusReview({ campus, onSaved }) {
  const [decision, setDecision] = useState(campus.location_verified_at ? 'verify' : '');
  const [citySearch, setCitySearch] = useState(campus.city_label || campus.city);
  const [city, setCity] = useState(campus.city_id ? { id: campus.city_id, label: campus.city_label, region: campus.city_region } : null);
  const [cities, setCities] = useState([]);
  const [cityError, setCityError] = useState(false);
  const [latitude, setLatitude] = useState(campus.latitude ?? '');
  const [longitude, setLongitude] = useState(campus.longitude ?? '');
  const [source, setSource] = useState(campus.location_source ?? '');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const busy = useRef(false);
  const verifying = decision === 'verify';

  useEffect(() => {
    if (!verifying) return;
    let active = true;
    const timer = setTimeout(() => {
      setCityError(false);
      request('campus_admin_cities', { country: campus.country_code, search_text: citySearch.trim() })
        .then(items => { if (active) setCities(items); })
        .catch(() => { if (active) { setCities([]); setCityError(true); } });
    }, 180);
    return () => { active = false; clearTimeout(timer); };
  }, [campus.country_code, citySearch, verifying]);

  async function save(event) {
    event.preventDefault();
    if (busy.current || !decision || (verifying && !city)) return;
    busy.current = true;
    setPending(true);
    setError('');
    try {
      await request('campus_admin_save', {
        campus_id: campus.id,
        expected_version: campus.location_version,
        decision,
        campus_city_id: verifying ? city.id : null,
        campus_latitude: verifying ? Number(latitude) : null,
        campus_longitude: verifying ? Number(longitude) : null,
        source_url: verifying ? source.trim() : null,
      });
      onSaved();
    } catch (cause) {
      setError(cause.code === '22023' ? 'Choose a matching city and enter campus coordinates with an HTTPS source.' : trustError(cause));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return <form className="trust-form" onSubmit={save}>
    <label>Decision<select required disabled={pending} value={decision} onChange={e => setDecision(e.target.value)}>
      <option value="">Choose a decision</option>
      <option value="verify">Publish verified campus location</option>
      <option value="list">List institution with location pending</option>
      <option value="pending">Keep institution out of the public list</option>
    </select></label>
    {verifying && <>
      <label>Search globe cities<input type="search" maxLength={100} disabled={pending} value={citySearch}
        onChange={e => { setCitySearch(e.target.value); setCity(null); setCities([]); }} /></label>
      <label>Globe city<select required disabled={pending} value={city?.id ?? ''}
        onChange={e => setCity(cities.find(item => item.id === Number(e.target.value)) ?? null)}>
        <option value="">Choose the campus city</option>
        {city && !cities.some(item => item.id === city.id) && <option value={city.id}>{city.label}</option>}
        {cities.map(item => <option key={item.id} value={item.id}>{[item.label, item.region].filter(Boolean).join(' · ')}</option>)}
      </select></label>
      {cityError ? <p role="alert">Couldn’t load cities. Change the search to retry.</p>
        : !city && !cities.length && <p>Try the city’s official name. If the city is missing, it must be added to the city catalog before publishing.</p>}
      <label>Campus latitude<input type="number" step="any" min="-90" max="90" required disabled={pending} value={latitude} onChange={e => setLatitude(e.target.value)} /></label>
      <label>Campus longitude<input type="number" step="any" min="-180" max="180" required disabled={pending} value={longitude} onChange={e => setLongitude(e.target.value)} /></label>
      <label>Public coordinate source<input type="url" placeholder="https://" required maxLength={1000} disabled={pending} value={source} onChange={e => setSource(e.target.value)} /></label>
      <label className="trust-confirm"><input type="checkbox" required disabled={pending} />I checked that these coordinates are on this campus.</label>
    </>}
    {error && <p className="error" role="alert">{error}</p>}
    <button className="primary" disabled={pending || !decision || (verifying && !city)}>{pending ? 'Saving…' : 'Save location review'}</button>
  </form>;
}

function CampusCommunitySettings({ institution, openCampus }) {
  const [description, setDescription] = useState(null);
  const { run, pending, error } = useAction();
  const load = useCallback(() => campusApi.directory(institution), [institution]);
  const resource = useResource(load);
  const community = resource.items?.[0];
  return <section className="trust-form" aria-label="Campus community settings">
    <h3>Campus community</h3>
    <Status resource={resource} />
    {resource.items && <>
      <form className="trust-form" onSubmit={event => {
        event.preventDefault();
        run(async () => {
          await campusApi.enable(institution, description ?? community?.description ?? '');
          setDescription(null);
          await resource.refresh();
        }, trustError);
      }}>
        <label>School information (optional)<textarea rows={3} maxLength={500} value={description ?? community?.description ?? ''} onChange={event => setDescription(event.target.value)} /></label>
        <div className="dialog-actions">
          <button className="account" disabled={pending}>{community ? 'Save school information' : 'Enable Campus community'}</button>
          {community && <button type="button" className="text-button" onClick={() => openCampus(institution)}>Open community</button>}
        </div>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
    </>}
  </section>;
}

function CampusAdminRow({ campus, openCampus, onSaved }) {
  const [expanded, setExpanded] = useState(false);
  return <details className="trust-card" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>{campus.name} · {[campus.campus, campus.city, countryNames.of(campus.country_code)].filter(Boolean).join(' · ')}</summary>
    <p>{campus.location_verified_at ? 'Location verified' : campus.listed ? 'Listed, location pending' : 'Awaiting review'}</p>
    <CampusReview campus={campus} onSaved={onSaved} />
    {expanded && campus.listed && openCampus && <CampusCommunitySettings institution={campus.id} openCampus={openCampus} />}
  </details>;
}

export function CampusAdmin({ openCampus }) {
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const [pendingOnly, setPendingOnly] = useState(true);
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState(null);
  const [saved, setSaved] = useState(false);
  const key = JSON.stringify([search, pendingOnly, page, revision]);

  useEffect(() => {
    let active = true;
    request('campus_admin_list', { search_text: search, pending_only: pendingOnly, page_number: page })
      .then(items => {
        if (!active) return;
        if (!items.length && page) setPage(page - 1);
        else setResult({ key, items });
      })
      .catch(() => { if (active) setResult({ key, error: true }); });
    return () => { active = false; };
  }, [key, page, pendingOnly, search]);
  const visible = result?.key === key ? result : null;

  return <section className="trust-admin" aria-label="Institution locations">
    <h1>Institution locations</h1>
    <form className="member-search-form" onSubmit={e => { e.preventDefault(); setSaved(false); setSearch(draft.trim()); setPage(0); }}>
      <label className="sr-only" htmlFor="campus-admin-search">Search institutions</label>
      <input id="campus-admin-search" type="search" maxLength={120} value={draft} onChange={e => setDraft(e.target.value)} placeholder="Search institutions" />
      <button className="account">Search</button>
    </form>
    <div className="view-switch" role="group" aria-label="Location status">
      <button onClick={() => { setPendingOnly(true); setPage(0); }} aria-pressed={pendingOnly}>Pending locations</button>
      <button onClick={() => { setPendingOnly(false); setPage(0); }} aria-pressed={!pendingOnly}>All institutions</button>
    </div>
    {saved && <p role="status">Campus review saved.</p>}
    {!visible && <p role="status">Loading institutions…</p>}
    {visible?.error && <p role="alert">Couldn’t load institutions. <button className="text-button" onClick={() => setRevision(v => v + 1)}>Try again</button></p>}
    {visible?.items?.length === 0 && <p>No matching institutions.</p>}
    {visible?.items?.slice(0, 25).map(campus => <CampusAdminRow key={`${campus.id}:${campus.location_version}`} campus={campus} openCampus={openCampus}
      onSaved={() => { setSaved(true); setRevision(v => v + 1); }} />)}
    {(page > 0 || visible?.items?.length > 25) && <div className="view-switch" aria-label="Institution pages">
      <button disabled={!page} onClick={() => setPage(n => n - 1)}>Previous</button>
      <button disabled={!(visible?.items?.length > 25)} onClick={() => setPage(n => n + 1)}>Next</button>
    </div>}
  </section>;
}
