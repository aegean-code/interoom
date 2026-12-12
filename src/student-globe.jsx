import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, ChevronRight, Globe2, GraduationCap, MapPin, Search, X } from 'lucide-react';
import { GlobeMap } from './globe-map';
import { membersApi } from './members-client';
import { campusApi } from './campus-api';
import { InstitutionFinder } from './institution-directory';
import { countryFlagUrl } from './country-flags';
import './student-globe.css';

const noPlaces = [];
const countFormat = new Intl.NumberFormat();
const searchable = value => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const schoolKey = value => searchable(value.trim().replace(/\s+/g, ' '));
const schoolFilter = school => school?.id ?? school?.label;
const regionLabel = place => place?.region && searchable(place.region) !== searchable(place.label) ? place.region : '';

function studentCount(count) {
  return `${countFormat.format(count)} ${count === 1 ? 'student' : 'students'}`;
}

function placeSummary(place) {
  if (place.count > 0) return studentCount(place.count);
  return place.id && place.kind ? 'Verified campus' : 'Campus locations';
}

function useGlobeData(load) {
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!load) return;
    let active = true;
    let request = 0;
    let running = false;
    async function refresh() {
      if (document.hidden || running) return;
      running = true;
      const version = ++request;
      try {
        const items = await load();
        if (active && version === request) setResult({ load, items });
      } catch {
        if (active && version === request) setResult({ load, error: true });
      } finally { running = false; }
    }
    refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    const timer = window.setInterval(refresh, 30_000);
    return () => {
      active = false;
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      window.clearInterval(timer);
    };
  }, [load, attempt]);
  return {
    data: load && result?.load === load ? result : null,
    retry() { setResult(null); setAttempt(value => value + 1); },
  };
}

function PanelState({ Icon, title, role, children }) {
  return <div className="globe-panel-state" role={role}>
    {Icon && <Icon size={30} strokeWidth={1.5} aria-hidden="true" />}
    <h2>{title}</h2>
    {children}
  </div>;
}

function CountryFlag({ code }) {
  const [failed, setFailed] = useState(false);
  // Flag images render consistently on Windows, where regional emoji can be letters.
  const url = countryFlagUrl(code);
  if (!url || failed) return <Globe2 size={17} aria-hidden="true" />;
  return <img src={url} alt="" width="28" height="21"
    loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
}

function PlaceList({ title, places, Icon, choose, flags = false }) {
  const [query, setQuery] = useState('');
  const input = useRef(null);
  const term = searchable(query.trim());
  const filtered = places.filter(place => [place.label, place.region, place.code]
    .some(value => value && searchable(value).includes(term)));

  return <>
    <div className="globe-search">
      <Search size={17} aria-hidden="true" />
      <input ref={input} type="search" aria-label={`Search ${title.toLowerCase()}`} placeholder={`Search ${title.toLowerCase()}`} value={query} onChange={event => setQuery(event.target.value)} />
      {query && <button type="button" className="icon-button" aria-label="Clear location search" onClick={() => {
        setQuery(''); input.current.focus();
      }}><X size={16} /></button>}
    </div>
    {term && <span className="sr-only" role="status">{filtered.length} matches</span>}
    {filtered.length > 0 ? <ul className="globe-places" aria-label={title}>
      {filtered.map(place => <li key={place.id ?? place.code ?? place.label}>
        <button type="button" onClick={() => choose(place)}>
          <span className="globe-place-icon">{flags ? <CountryFlag code={place.code} /> : <Icon size={17} aria-hidden="true" />}</span>
          <span className="globe-place-name"><strong>{place.label}</strong>{regionLabel(place) && <small>{regionLabel(place)}</small>}</span>
          <span className="globe-place-count">{placeSummary(place)}</span>
          <ChevronRight className="globe-place-next" size={15} aria-hidden="true" />
        </button>
      </li>)}
    </ul> : <p className="globe-no-results" role="status">No matching {title.toLowerCase()}.</p>}
  </>;
}

function PlacePanel({ countries, placeData, country, city, schools, school, cluster, clearCluster, onSelect, openMembers, openCommunity, heading }) {
  const cities = placeData.data?.items;
  const selected = school || city || country;
  const title = city ? 'Schools and universities' : country ? 'Cities' : 'Countries';
  const entries = city ? (cluster ? schools.filter(item => cluster.includes(item.id)) : schools) : country ? cities : countries;
  const PlaceIcon = school ? GraduationCap : city ? MapPin : Globe2;
  const details = school ? [school.region, school.city || city.label, country.label]
    : selected ? [regionLabel(city), placeSummary(selected)] : [];

  function choose(place) {
    if (city) onSelect(country.code, city.id, schoolFilter(place));
    else if (country) onSelect(country.code, place.id);
    else onSelect(place.code);
  }

  return <>
    {selected && <nav className="globe-breadcrumbs" aria-label="Globe locations">
      <button type="button" onClick={() => onSelect(null)}><Globe2 size={15} aria-hidden="true" /> Countries</button>
      {city && <>
        <ChevronRight size={13} aria-hidden="true" />
        <button type="button" onClick={() => onSelect(country.code)}><CountryFlag code={country.code} />{country.label}</button>
      </>}
      {school && <>
        <ChevronRight size={13} aria-hidden="true" />
        <button type="button" onClick={() => onSelect(country.code, city.id)}>{city.label}</button>
      </>}
    </nav>}
    <header className={`globe-country-heading${selected ? ' globe-place-heading' : ''}`}>
      {selected && <span className="globe-heading-icon">{country && !city ? <CountryFlag code={country.code} /> : <PlaceIcon size={21} aria-hidden="true" />}</span>}
      <div>
        <h2 ref={heading} tabIndex={-1} aria-live="polite">{selected?.label || 'Countries'}</h2>
        {selected ? <p>{details.filter(Boolean).join(' · ')}</p>
          : <p>Choose a country to see its cities.</p>}
      </div>
    </header>

    {school && !cluster ? <p className="globe-school-detail">{[
      school.id && 'Verified public campus location',
      school.count > 0 && `${studentCount(school.count)} share this ${school.id ? 'campus' : 'school'}`,
    ].filter(Boolean).join(' · ')}</p>
      : <>
        {country && <h3 className="globe-list-heading">{cluster ? 'Nearby campuses' : title}</h3>}
        {cluster && <button type="button" className="text-button" onClick={clearCluster}>Show all schools and universities</button>}
        {entries?.length > 0 ? (
          <PlaceList key={cluster?.join(',') ?? city?.id ?? country?.code ?? 'world'} title={title} places={entries} Icon={city ? GraduationCap : country ? MapPin : Globe2} flags={!country && !city} choose={choose} />
        ) : placeData.data?.error && country ? (
          <p className="globe-inline-state" role="alert">Couldn’t load cities. <button className="text-button" type="button" onClick={placeData.retry}>Try again</button></p>
        ) : !cities && country ? (
          <p className="globe-inline-state" role="status">Loading cities…</p>
        ) : (
          <p className="globe-inline-state">{city ? 'No campus locations or shared schools in this city yet.' : 'No student cities or campus locations in this country yet.'}</p>
        )}
      </>}

    {(openCommunity || (!city && country?.count > 0)) && <div className="globe-panel-actions">
      {openCommunity && <button className="account" type="button" onClick={openCommunity}>Open Campus community <ArrowRight size={16} /></button>}
      {!city && country?.count > 0 && <button className="primary" type="button" onClick={() => openMembers(country.code)}>
        Browse students in this country <ArrowRight size={16} />
      </button>}
    </div>}
  </>;
}

export default function GlobePage({ eligible, loading, selectedCode, selectedCityId, selectedSchoolName, onSelect, signIn, openMembers, openCampus, editProfile, api = membersApi }) {
  const loadCountries = useCallback(() => api.countries(), [api]);
  const countryData = useGlobeData(eligible ? loadCountries : null);
  const countries = countryData.data?.items ?? noPlaces;
  const country = countries.find(place => place.code === selectedCode);
  const code = country?.code;
  const loadCities = useCallback(() => api.places(code), [api, code]);
  const placeData = useGlobeData(eligible && code ? loadCities : null);
  const cities = placeData.data?.items ?? noPlaces;
  const city = cities.find(place => place.id === selectedCityId);
  const campuses = city?.campuses ?? city?.schools.filter(item => item.id && item.coordinates) ?? noPlaces;
  const schools = city ? [...campuses, ...city.schools.filter(item => !item.id)] : noPlaces;
  const school = selectedSchoolName && schools.find(place => schoolKey(schoolFilter(place)) === schoolKey(selectedSchoolName));
  const schoolId = school?.id;
  const loadCommunity = useCallback(() => campusApi.directory(schoolId), [schoolId]);
  const community = useGlobeData(eligible && openCampus && schoolId ? loadCommunity : null).data?.items?.[0];
  const [cluster, setCluster] = useState(null);
  const currentCluster = cluster?.city === city?.id ? cluster?.ids : null;
  const total = countries.reduce((sum, place) => sum + place.count, 0);
  const heading = useRef(null);
  const focusHeading = useRef(false);

  function select(code, id, schoolName) {
    setCluster(null);
    if (code === selectedCode && (id ?? null) === selectedCityId && (schoolName ?? null) === selectedSchoolName) return;
    focusHeading.current = true;
    onSelect(code, id, schoolName);
  }

  useEffect(() => {
    if (!focusHeading.current || !heading.current) return;
    heading.current.focus({ preventScroll: true });
    const panel = heading.current.closest('.globe-country-panel');
    const rect = panel.getBoundingClientRect();
    if (rect.top < 0 || rect.top > window.innerHeight - 160) {
      const atlas = panel.previousElementSibling;
      if (atlas.offsetHeight + 200 < window.innerHeight) atlas.scrollIntoView({ block: 'start' });
      else heading.current.scrollIntoView({ block: 'center' });
    }
    focusHeading.current = false;
  }, [selectedCode, selectedCityId, selectedSchoolName, currentCluster]);

  return <section className="student-globe" aria-labelledby="student-globe-title">
    <header className="student-globe-heading">
      <div>
        <h1 id="student-globe-title">Student Globe</h1>
        <p>Explore shared student locations and verified campuses.</p>
      </div>
      {eligible && <button className="account globe-edit-profile" type="button" onClick={editProfile}><MapPin size={16} /> Edit my globe location</button>}
    </header>

    <InstitutionFinder onCampus={openCampus} onGlobe={item => eligible
      ? select(item.country_code, item.globe_city_id, item.id) : signIn()} />

    <div className="student-globe-layout">
      <figure className="globe-atlas">
        <div className="globe-atlas-meta">
          <span>{country && <CountryFlag key={country.code} code={country.code} />}{[country?.label, city?.label].filter(Boolean).join(' / ') || 'World view'}</span>
          {selectedCode && <button type="button" className="text-button" onClick={() => select(null)}><Globe2 size={16} /> World view</button>}
          {!selectedCode && countryData.data?.items && <span>{countFormat.format(countries.length)} {countries.length === 1 ? 'country' : 'countries'}{total > 0 && <> <i aria-hidden="true">·</i> {studentCount(total)}</>}</span>}
        </div>
        <GlobeMap countries={countries} selectedCode={code} onSelect={select}
          cities={cities} selectedCityId={city?.id} onSelectCity={id => select(code, id)} campuses={campuses}
          selectedSchool={school} onSelectCampuses={items => {
            if (items.length === 1) select(code, city.id, items[0].id);
            else {
              focusHeading.current = true;
              setCluster({ city: city.id, ids: items.map(item => item.id) });
              if (selectedSchoolName) onSelect(code, city.id);
            }
          }} />
        <figcaption className="globe-atlas-caption">
          <span>Drag to rotate<span className="globe-key-hint"> · Home to reset</span></span>
          {campuses.length > 0 ? <span className="globe-legend"><i className="globe-legend-campus" aria-hidden="true" /> Verified campus</span>
            : <>
              {(country ? cities : countries).some(place => place.count > 0) && <span className="globe-legend"><i aria-hidden="true" /> {country ? 'Cities with students' : 'Countries with students'}</span>}
              {(country ? cities : countries).some(place => !place.count) && <span className="globe-legend"><i className="globe-legend-catalog" aria-hidden="true" /> Campus locations</span>}
            </>}
        </figcaption>
      </figure>

      <div className="globe-country-panel">
        {loading || (eligible && !countryData.data) ? (
          <p className="globe-panel-state" role="status">Loading student countries…</p>
        ) : !eligible ? (
          <PanelState Icon={Globe2} title="Meet students around the world">
            <p>Sign in with a confirmed email and complete your profile to see the places other students share.</p>
            <button className="primary" type="button" onClick={signIn}>Sign in or complete profile <ArrowRight size={16} /></button>
          </PanelState>
        ) : countryData.data.error ? (
          <PanelState title="Couldn’t load countries" role="alert">
            <button className="account" type="button" onClick={countryData.retry}>Try again</button>
          </PanelState>
        ) : countries.length === 0 ? (
          <PanelState Icon={MapPin} title="No countries to show yet">
            <p>Places appear as discoverable members add them to their profiles.</p>
            <button className="account" type="button" onClick={() => openMembers(null)}>Browse members <ArrowRight size={16} /></button>
          </PanelState>
        ) : (
          <PlacePanel key={JSON.stringify([code, city?.id, school?.id ?? school?.label, currentCluster])} countries={countries} placeData={placeData} country={country} city={city} schools={schools} school={school}
            heading={heading} onSelect={select} openMembers={openMembers} openCommunity={community && (() => openCampus(community.institution_id))}
            cluster={currentCluster} clearCluster={() => setCluster(null)} />
        )}
      </div>
    </div>
  </section>;
}
