import React, { useEffect, useId, useRef, useState } from 'react';
import isoCodes from 'i18n-iso-countries/codes.json';

const regions = new Intl.DisplayNames(['en'], { type: 'region' });
export const countryOptions = isoCodes.map(([id]) => ({ id, label: regions.of(id) }))
  .sort((a, b) => a.label.localeCompare(b.label));
const emptySubmission = { name: '', kind: 'school', city: '', campus: '' };
const invalidNames = new Set(['na', 'none', 'null', 'unknown', 'notspecified', 'notapplicable', 'noschool',
  'nouniversity', 'skip', 'test', 'testing', 'placeholder', 'tbd', 'asdf', 'qwerty', 'xxx', 'school', 'university', 'other']);
const normalize = value => value.trim().replace(/\s+/g, ' ');
const searchKey = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function validName(value, maxLength) {
  return value.length >= 2 && value.length <= maxLength && /\p{L}/u.test(value)
    && !invalidNames.has(searchKey(value).replace(/[\p{P}\s]/gu, ''));
}

export function registrationFields(saved, draft) {
  const selected = saved ?? draft?.selected;
  const submitted = draft?.submitted;
  return {
    countryCode: saved?.country_code ?? (typeof draft?.countryCode === 'string' ? draft.countryCode : ''),
    selected: typeof selected?.id === 'string' && typeof selected?.name === 'string'
      ? { ...selected, city: typeof selected.city === 'string' ? selected.city : '', campus: typeof selected.campus === 'string' ? selected.campus : '' }
      : null,
    submitted: !saved && typeof submitted?.name === 'string' && typeof submitted?.city === 'string'
      ? { ...emptySubmission, ...submitted, campus: typeof submitted.campus === 'string' ? submitted.campus : '' }
      : null,
    shareCampus: saved?.share_campus === true || (!saved && draft?.shareCampus === true),
  };
}

export function validateRegistration(value) {
  const { countryCode, selected, submitted, shareCampus } = value;
  if (!countryOptions.some(country => country.id === countryCode)) throw { code: 'registration_country' };
  if (submitted) {
    const name = normalize(submitted.name);
    const city = normalize(submitted.city);
    const campus = normalize(submitted.campus);
    if (!validName(name, 120) || !validName(city, 100) || campus.length > 100
      || !['school', 'university'].includes(submitted.kind)) throw { code: 'registration_institution' };
    return { countryCode, selected: null, submitted: { name, city, campus, kind: submitted.kind }, shareCampus };
  }
  if (!selected || selected.country_code !== countryCode) throw { code: 'registration_institution' };
  return { countryCode, selected, submitted: null, shareCampus };
}

function SearchPicker({ title, options, selected, onChange, query, onQuery, disabled, placeholder, status }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const resultsList = useRef(null);
  const visible = open && !disabled && options.length > 0;

  useEffect(() => {
    if (visible && active >= 0) resultsList.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [active, visible]);

  function choose(option) {
    onChange(option);
    onQuery('');
    setOpen(false);
    setActive(-1);
  }

  return <div className="registration-picker">
    <label htmlFor={id}>{title}</label>
    <input id={id} type="text" role="combobox" autoComplete="off" aria-autocomplete="list"
      aria-expanded={visible} aria-controls={`${id}-results`} aria-required="true"
      aria-activedescendant={visible && options[active] ? `${id}-option-${active}` : undefined}
      disabled={disabled} placeholder={placeholder} value={selected?.label ?? query}
      onFocus={() => setOpen(true)} onBlur={() => { setOpen(false); setActive(-1); }}
      onChange={event => { onChange(null); onQuery(event.target.value); setOpen(true); setActive(-1); }}
      onKeyDown={event => {
        if (event.key === 'Escape' && open) {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          setActive(-1);
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          setOpen(true);
          setActive(index => event.key === 'ArrowDown' ? Math.min(index + 1, options.length - 1) : Math.max(0, index - 1));
        } else if (event.key === 'Enter' && visible && options[active]) {
          event.preventDefault();
          choose(options[active]);
        }
      }} />
    <ul ref={resultsList} id={`${id}-results`} role="listbox" aria-label={title} hidden={!visible}>
      {options.map((option, index) => <li key={option.id} id={`${id}-option-${index}`} role="option"
        aria-selected={index === active}
        onPointerDown={event => { if (event.pointerType === 'mouse') event.preventDefault(); }}
        onMouseDown={event => event.preventDefault()}
        onClick={() => choose(option)}>{option.label}</li>)}
    </ul>
    {status && <small role="status">{status}</small>}
  </div>;
}

function institutionLabel(institution) {
  return [institution.name, institution.campus, institution.city, regions.of(institution.country_code)].filter(Boolean).join(' · ');
}

export function RegistrationFields({ value, onChange, search, disabled }) {
  const { countryCode, selected, submitted, shareCampus } = value;
  const [countryQuery, setCountryQuery] = useState('');
  const [schoolQuery, setSchoolQuery] = useState('');
  const [results, setResults] = useState([]);
  const [loadState, setLoadState] = useState('idle');
  const [retry, setRetry] = useState(0);
  const activeSearch = useRef(0);
  const searchTerm = schoolQuery.trim();
  const submitting = Boolean(submitted);

  useEffect(() => {
    const run = ++activeSearch.current;
    setResults([]);
    setLoadState('idle');
    if (!countryCode || submitting) return;
    setLoadState('loading');
    const timer = setTimeout(async () => {
      try {
        const matches = await search(countryCode, searchTerm);
        if (run === activeSearch.current) {
          setResults(matches.map(row => ({ ...row, label: institutionLabel(row) })));
          setLoadState('success');
        }
      } catch {
        if (run === activeSearch.current) setLoadState('error');
      }
    }, 160);
    return () => { clearTimeout(timer); activeSearch.current++; };
  }, [countryCode, retry, search, searchTerm, submitting]);

  function chooseCountry(country) {
    if ((country?.id ?? '') === countryCode) return;
    setSchoolQuery('');
    setResults([]);
    onChange({ ...value, countryCode: country?.id ?? '', selected: null, submitted: null });
  }

  return <fieldset className="registration-fields" disabled={disabled} aria-label="School and country">
    <SearchPicker title="Country" options={countryOptions.filter(country => searchKey(country.label).includes(searchKey(countryQuery))
      || country.id.toLowerCase() === countryQuery.trim().toLowerCase())}
      selected={countryOptions.find(country => country.id === countryCode)} onChange={chooseCountry}
      query={countryQuery} onQuery={setCountryQuery} placeholder="Search countries" />
    {!submitting ? <>
      <SearchPicker title="School or university" options={results}
        selected={selected ? { ...selected, label: institutionLabel(selected) } : null}
        onChange={institution => onChange({ ...value, selected: institution })}
        query={schoolQuery} onQuery={setSchoolQuery} disabled={!countryCode}
        placeholder={countryCode ? 'Search by name, campus or city' : 'Choose a country first'}
        status={loadState === 'loading' && searchTerm ? 'Searching…' : loadState === 'success' && !results.length ? 'No matching institutions.' : ''} />
      {loadState === 'error' && <p className="state">Couldn’t load institutions. <button type="button" className="text-button" onClick={() => setRetry(value => value + 1)}>Try again</button></p>}
      {selected?.listed === false && <small>This institution is pending review.</small>}
      {countryCode && <button type="button" className="text-button" onClick={() => onChange({ ...value, selected: null, submitted: { ...emptySubmission, name: schoolQuery } })}>Submit a missing institution</button>}
    </> : <>
      <label>School or university name<input required minLength={2} maxLength={120} value={submitted.name} onChange={e => onChange({ ...value, submitted: { ...submitted, name: e.target.value } })} /></label>
      <label>Institution type<select value={submitted.kind} onChange={e => onChange({ ...value, submitted: { ...submitted, kind: e.target.value } })}>
        <option value="school">International school</option><option value="university">University</option>
      </select></label>
      <label>Campus city<input required minLength={2} maxLength={100} value={submitted.city} onChange={e => onChange({ ...value, submitted: { ...submitted, city: e.target.value } })} /></label>
      <label>Campus name (optional)<input maxLength={100} value={submitted.campus} onChange={e => onChange({ ...value, submitted: { ...submitted, campus: e.target.value } })} /></label>
      <button type="button" className="text-button" onClick={() => onChange({ ...value, submitted: null })}>Search the institution list</button>
    </>}
    <label className="registration-share"><input type="checkbox" checked={shareCampus} onChange={e => onChange({ ...value, shareCampus: e.target.checked })} />
      Include my campus in group counts on the Student Globe
    </label>
    <small>Interoom uses your institution for campus access and student verification. Other members can see your country. Campus counts also follow your discoverability setting.</small>
  </fieldset>;
}
