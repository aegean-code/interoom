import React, { useCallback, useEffect, useState } from 'react';
import { Status, useAction, useResource } from './async-ui';
import { campusApi } from './campus-api';
import { supabase } from './community';
import { trustError } from './trust-api';
import { countryOptions } from './registration';
import { parseInstitutionCsv } from './institution-csv';

const countryNames = new Intl.DisplayNames(['en'], { type: 'region' });
async function request(name, args) {
  const result = await supabase.rpc(name, args);
  if (result.error) throw result.error;
  return result.data;
}

function institutionError(error) {
  if (['22023', '23505'].includes(error?.code)) return error.code === '23505'
    ? 'An institution with this name, type, country, city, and campus already exists.' : error.message;
  return trustError(error);
}

function InstitutionForm({ campus, onSaved, onCancel }) {
  const [fields, setFields] = useState(() => ({
    name: campus?.name ?? '', kind: campus?.kind ?? 'school', country_code: campus?.country_code ?? '',
    city: campus?.city ?? '', campus: campus?.campus ?? '',
    latitude: campus?.latitude ?? campus?.proposed_latitude ?? '',
    longitude: campus?.longitude ?? campus?.proposed_longitude ?? '',
    source_url: campus?.location_source ?? campus?.proposed_source ?? '',
  }));
  const [decision, setDecision] = useState(campus?.location_verified_at ? 'verify' : campus?.listed ? 'list' : 'pending');
  const [reviewed, setReviewed] = useState(false);
  const [cityId, setCityId] = useState(campus?.city_id ?? '');
  const { run, pending, error } = useAction();
  const verifying = decision === 'verify';
  const load = useCallback(() => verifying && fields.country_code && fields.city.trim().length >= 2
    ? request('campus_admin_cities', { country: fields.country_code, search_text: fields.city.trim() }) : Promise.resolve([]),
  [verifying, fields.country_code, fields.city]);
  const cities = useResource(load);
  const field = key => event => {
    setFields(previous => ({ ...previous, [key]: event.target.value }));
    setReviewed(false);
    if (key === 'city' || key === 'country_code') setCityId('');
  };

  return <form className="trust-form" onSubmit={event => {
    event.preventDefault();
    run(async () => {
      await request('institution_admin_save', { fields, institution_id: campus?.id ?? null,
        expected_version: campus?.location_version ?? null, decision, source_reviewed: reviewed,
        selected_city: cityId ? Number(cityId) : null });
      onSaved();
    }, institutionError);
  }}>
    <label>Institution name<input required minLength={2} maxLength={120} disabled={pending} value={fields.name} onChange={field('name')} /></label>
    <div className="institution-fields">
      <label>Institution type<select value={fields.kind} disabled={pending} onChange={field('kind')}>
        <option value="school">School</option><option value="university">University</option>
      </select></label>
      <label>Country<select required value={fields.country_code} disabled={pending} onChange={field('country_code')}>
        <option value="">Choose a country</option>
        {countryOptions.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
      </select></label>
      <label>City<input required minLength={2} maxLength={100} disabled={pending} value={fields.city} onChange={field('city')} /></label>
      <label>Campus name (optional)<input maxLength={100} disabled={pending} value={fields.campus} onChange={field('campus')} /></label>
      <label>Latitude<input type="number" step="any" min="-90" max="90" required={verifying} disabled={pending} value={fields.latitude} onChange={field('latitude')} /></label>
      <label>Longitude<input type="number" step="any" min="-180" max="180" required={verifying} disabled={pending} value={fields.longitude} onChange={field('longitude')} /></label>
    </div>
    <label>Public location source URL<input type="url" placeholder="https://" maxLength={1000} required={verifying} disabled={pending}
      value={fields.source_url} onChange={field('source_url')} /></label>
    <label>Location status<select value={decision} disabled={pending} onChange={event => { setDecision(event.target.value); setReviewed(false); }}>
      <option value="pending">Pending review (private)</option>
      <option value="list">Public listing, location pending</option>
      <option value="verify">Publish verified location</option>
    </select></label>
    {verifying && <>
      <label>Globe city<select value={cityId} disabled={pending} onChange={event => { setCityId(event.target.value); setReviewed(false); }}>
        <option value="">Match by city name</option>
        {cityId && campus?.city_id === Number(cityId) && !cities.items?.some(item => item.id === Number(cityId)) && <option value={cityId}>{campus.city_label}</option>}
        {cities.items?.map(item => <option key={item.id} value={item.id}>{[item.label, item.region].filter(Boolean).join(' · ')}</option>)}
      </select></label>
      {cities.error && <p role="status">Couldn’t load Globe cities. <button type="button" className="text-button" onClick={cities.refresh}>Retry</button></p>}
      <label className="trust-confirm"><input type="checkbox" required disabled={pending} checked={reviewed} onChange={event => setReviewed(event.target.checked)} />
        I reviewed the public source, city, and campus coordinates.</label>
    </>}
    {error && <p className="error" role="alert">{error}</p>}
    <div className="dialog-actions">
      <button className="primary" disabled={pending}>{pending ? 'Saving…' : 'Save institution'}</button>
      {onCancel && <button type="button" className="text-button" disabled={pending} onClick={onCancel}>Cancel</button>}
    </div>
  </form>;
}

function InstitutionImport({ onSaved, onCancel }) {
  const [preview, setPreview] = useState(null);
  const [report, setReport] = useState(null);
  const { run, pending, error } = useAction();
  function choose(event) {
    const [file] = event.target.files;
    if (!file) return;
    setPreview(null);
    setReport(null);
    run(async () => {
      if (file.size > 200_000) throw new Error('Choose a CSV smaller than 200 KB.');
      const entries = parseInstitutionCsv(await file.text());
      const results = await request('institution_admin_import', { entries, apply_import: false });
      setPreview({ entries, results });
    }, cause => cause.code ? institutionError(cause) : cause.message);
  }
  const results = report ?? preview?.results;
  const accepted = results?.filter(entry => entry.status !== 'rejected').length;
  return <section className="trust-card" aria-label="Import institution CSV">
    <h2>Import institution CSV</h2>
    <p>Use headers <code>name,kind,country_code,city</code>. Optional headers are <code>campus,latitude,longitude,source_url</code>. Use two-letter country codes. Imported records stay pending until reviewed.</p>
    <label className="trust-form">CSV file<input type="file" accept=".csv,text/csv" onChange={choose} disabled={pending} /></label>
    {error && <p className="error" role="alert">{error}</p>}
    {results && <>
      <p role="status">{accepted} {report ? 'accepted' : 'ready to import'} · {results.length - accepted} rejected</p>
      <ol className="institution-import-results" aria-label={report ? 'Import report' : 'Import preview'}>
        {results.map(entry => <li key={entry.row}><strong>Row {entry.row}</strong> · {entry.name || 'Unnamed institution'} · {entry.issue || (report ? 'Imported, pending review' : 'Ready')}</li>)}
      </ol>
    </>}
    <div className="dialog-actions">
      {!report && preview && <button className="primary" disabled={pending || !accepted} onClick={() => run(async () => {
        const results = await request('institution_admin_import', { entries: preview.entries, apply_import: true });
        setReport(results);
        onSaved('Import finished.');
      }, institutionError)}>{pending ? 'Importing…' : 'Import ready records'}</button>}
      <button type="button" className="text-button" disabled={pending} onClick={onCancel}>{report ? 'Close report' : 'Cancel'}</button>
    </div>
  </section>;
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
    {expanded && <InstitutionForm campus={campus} onSaved={onSaved} />}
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
  const [saved, setSaved] = useState('');
  const [editor, setEditor] = useState(null);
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
    <div className="dialog-actions">
      <button className="primary" aria-expanded={editor === 'add'} onClick={() => setEditor(editor === 'add' ? null : 'add')}>Add institution</button>
      <button className="account" aria-expanded={editor === 'import'} onClick={() => setEditor(editor === 'import' ? null : 'import')}>Import CSV</button>
    </div>
    {editor === 'add' && <section className="trust-card" aria-label="Add institution"><h2>Add institution</h2>
      <InstitutionForm onSaved={() => { setEditor(null); setSaved('Institution added.'); setPendingOnly(false); setSearch(''); setDraft(''); setPage(0); setRevision(v => v + 1); }}
        onCancel={() => setEditor(null)} />
    </section>}
    {editor === 'import' && <InstitutionImport onSaved={message => { setSaved(message); setRevision(v => v + 1); }} onCancel={() => setEditor(null)} />}
    <form className="member-search-form" onSubmit={e => { e.preventDefault(); setSaved(''); setSearch(draft.trim()); setPage(0); }}>
      <label className="sr-only" htmlFor="campus-admin-search">Search institutions</label>
      <input id="campus-admin-search" type="search" maxLength={120} value={draft} onChange={e => setDraft(e.target.value)} placeholder="Search institutions" />
      <button className="account">Search</button>
    </form>
    <div className="view-switch" role="group" aria-label="Location status">
      <button onClick={() => { setPendingOnly(true); setPage(0); }} aria-pressed={pendingOnly}>Pending locations</button>
      <button onClick={() => { setPendingOnly(false); setPage(0); }} aria-pressed={!pendingOnly}>All institutions</button>
    </div>
    {saved && <p role="status">{saved}</p>}
    {!visible && <p role="status">Loading institutions…</p>}
    {visible?.error && <p role="alert">Couldn’t load institutions. <button className="text-button" onClick={() => setRevision(v => v + 1)}>Try again</button></p>}
    {visible?.items?.length === 0 && <p>No matching institutions.</p>}
    {visible?.items?.slice(0, 25).map(campus => <CampusAdminRow key={`${campus.id}:${campus.location_version}`} campus={campus} openCampus={openCampus}
      onSaved={() => { setSaved('Institution saved.'); setRevision(v => v + 1); }} />)}
    {(page > 0 || visible?.items?.length > 25) && <div className="view-switch" aria-label="Institution pages">
      <button disabled={!page} onClick={() => setPage(n => n - 1)}>Previous</button>
      <button disabled={!(visible?.items?.length > 25)} onClick={() => setPage(n => n + 1)}>Next</button>
    </div>}
  </section>;
}
