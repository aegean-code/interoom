import React, { useCallback, useId, useState } from 'react';
import { ArrowRight, MapPin } from 'lucide-react';
import { Status, useResource } from './async-ui';
import { campusApi } from './campus-api';

export function InstitutionDirectory({ onGlobe, onCampus, api = campusApi }) {
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const input = useId();
  const load = useCallback(() => api.institutions(search, page), [api, search, page]);
  const resource = useResource(load);
  return <section className="institution-directory" aria-label="Public institution listings">
    <form className="member-search-form" onSubmit={event => { event.preventDefault(); setSearch(draft.trim()); setPage(0); }}>
      <label className="sr-only" htmlFor={input}>Search schools and universities</label>
      <input id={input} type="search" maxLength={120} value={draft} onChange={event => setDraft(event.target.value)} placeholder="Name, country or city" />
      <button className="account">Search</button>
    </form>
    <Status resource={resource} loading="Loading institutions…" />
    {resource.items?.length === 0 && <p className="state" role="status">No institutions match. Try another name, city, or country.</p>}
    {resource.items?.length > 0 && <ul className="institution-results">
      {resource.items.slice(0, 20).map(item => <li key={item.id}>
        <strong>{item.name}</strong>
        <small>{[item.kind === 'university' ? 'University' : 'School', item.campus, item.city, item.country].filter(Boolean).join(' · ')}</small>
        <small>{item.campus_enabled ? 'Participating Interoom Campus' : 'Public institution listing'} · {item.verified_location ? 'Location verified' : 'Location pending'}</small>
        <div className="institution-result-actions">
          {item.verified_location && onGlobe && <button className="text-button" onClick={() => onGlobe(item)}><MapPin size={15} aria-hidden="true" /> View on Globe</button>}
          {item.campus_enabled && onCampus && <button className="text-button" onClick={() => onCampus(item.id)}>Open Campus <ArrowRight size={15} aria-hidden="true" /></button>}
        </div>
      </li>)}
    </ul>}
    {(page > 0 || resource.items?.length > 20) && <nav className="pagination" aria-label="Institution pages">
      <button className="text-button" disabled={page === 0} onClick={() => setPage(value => value - 1)}>Previous</button>
      <span>Page {page + 1}</span>
      <button className="text-button" disabled={!(resource.items?.length > 20)} onClick={() => setPage(value => value + 1)}>Next</button>
    </nav>}
  </section>;
}

export function InstitutionFinder(props) {
  const [open, setOpen] = useState(false);
  return <details className="institution-finder" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Find a school or university</summary>
    {open && <InstitutionDirectory {...props} />}
  </details>;
}
