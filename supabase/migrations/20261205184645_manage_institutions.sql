begin;

-- Proposed coordinates are available only through the administrator queue.
alter table public.institutions
  add column proposed_latitude double precision,
  add column proposed_longitude double precision,
  add column proposed_source text;

create function interoom_private.institution_fields(fields jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  title text := btrim(regexp_replace(fields->>'name', '[[:space:] ]+', ' ', 'g'));
  city_name text := btrim(regexp_replace(fields->>'city', '[[:space:] ]+', ' ', 'g'));
  campus_name text := btrim(regexp_replace(coalesce(fields->>'campus', ''), '[[:space:] ]+', ' ', 'g'));
  region_code text := upper(btrim(fields->>'country_code'));
  institution_type text := lower(btrim(fields->>'kind'));
  source text := nullif(btrim(fields->>'source_url'), '');
  lat double precision;
  lng double precision;
begin
  if jsonb_typeof(fields) is distinct from 'object' then
    raise exception 'Each import record must contain institution fields.' using errcode='22023';
  end if;
  lat := nullif(btrim(fields->>'latitude'), '')::double precision;
  lng := nullif(btrim(fields->>'longitude'), '')::double precision;
  if exists(select 1 from jsonb_each(fields) field where field.key in ('name','city','campus','country_code','kind','source_url')
      and jsonb_typeof(field.value) not in ('string','null'))
    or not interoom_private.registration_valid_name(title, 2, 120)
    or not interoom_private.registration_valid_name(city_name, 2, 100)
    or char_length(campus_name) > 100 or institution_type is null or institution_type not in ('school','university')
    or not exists (select 1 from interoom_private.social_globe_country_aliases a where a.code = region_code and a.alias = lower(region_code)) then
    raise exception 'Enter a valid institution name, type, country code, and city.' using errcode='22023';
  end if;
  if (lat is null) <> (lng is null) or lat not between -90 and 90 or lng not between -180 and 180 then
    raise exception 'Enter both latitude and longitude within their valid ranges.' using errcode='22023';
  end if;
  if source is not null and (char_length(source) > 1000 or source !~ '^https://[a-zA-Z0-9][a-zA-Z0-9.-]*\.[a-zA-Z]{2,}([/?#][^[:space:]]*)?$') then
    raise exception 'Enter a public HTTPS source URL.' using errcode='22023';
  end if;
  return jsonb_build_object('name',title,'city',city_name,'campus',campus_name,'kind',institution_type,
    'country_code',region_code,'source_url',source,'latitude',lat,'longitude',lng);
exception when invalid_text_representation or numeric_value_out_of_range then
  raise exception 'Enter numeric latitude and longitude.' using errcode='22023';
end;
$$;

create function interoom_private.institution_duplicate(fields jsonb, edited uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists(select 1 from public.institutions i where i.id is distinct from edited
    and i.country_code = fields->>'country_code' and i.kind = fields->>'kind'
    and interoom_private.social_country_key(i.name) = interoom_private.social_country_key(fields->>'name')
    and interoom_private.social_country_key(i.city) = interoom_private.social_country_key(fields->>'city')
    and interoom_private.social_country_key(i.campus) = interoom_private.social_country_key(fields->>'campus'));
$$;

create function interoom_private.institution_admin_save(
  fields jsonb, institution_id uuid, expected_version integer, decision text, source_reviewed boolean, selected_city integer
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  value jsonb;
  current_row public.institutions%rowtype;
  record_id uuid := institution_id;
  record_version integer := expected_version;
  city_ref integer := selected_city;
  matches integer;
begin
  perform interoom_private.trust_require_admin();
  value := interoom_private.institution_fields(fields);
  if decision is null or decision not in ('pending','list','verify') then
    raise exception 'Choose a location status.' using errcode='22023';
  end if;
  if interoom_private.institution_duplicate(value, record_id) then
    raise exception 'An institution with this name, type, country, city, and campus already exists.' using errcode='23505';
  end if;
  if record_id is not null then
    select * into current_row from public.institutions where id = record_id for update;
    if not found or current_row.location_version is distinct from expected_version then
      raise exception 'This institution has changed. Refresh and try again.' using errcode='40001';
    end if;
    if current_row.country_code <> value->>'country_code' and (
      exists(select 1 from interoom_private.profile_institutions links where links.institution_id = record_id)
      or exists(select 1 from interoom_private.campus_communities community where community.institution_id = record_id)
    ) then raise exception 'Change the country only for institutions without profile or Campus links.' using errcode='22023'; end if;
    -- Clear the public proof before coordinating a replacement in the same transaction.
    update public.institutions set name=value->>'name', kind=value->>'kind', country_code=value->>'country_code',
      city=value->>'city', campus=value->>'campus', city_id=null, latitude=null, longitude=null,
      location_source=null, location_verified_at=null
    where id=record_id;
  else
    insert into public.institutions(name,kind,country_code,city,campus)
      values(value->>'name',value->>'kind',value->>'country_code',value->>'city',value->>'campus')
      returning id, location_version into record_id, record_version;
  end if;
  if decision = 'verify' then
    if source_reviewed is distinct from true or value->>'source_url' is null or value->>'latitude' is null then
      raise exception 'Review the source and confirm the campus coordinates before verification.' using errcode='22023';
    end if;
    if city_ref is null then
      perform pg_advisory_xact_lock(hashtextextended('institution-city-catalog', 0));
      select count(*), min(c.id) into matches, city_ref from interoom_private.social_globe_cities c
      where c.country_code = value->>'country_code'
        and interoom_private.social_country_key(c.label) = interoom_private.social_country_key(value->>'city');
      if matches > 1 then
        raise exception 'Choose the matching city and region from the Globe catalog.' using errcode='22023';
      end if;
      if city_ref is null then
        -- For a new city use the reviewed campus as its approximate map position.
        insert into interoom_private.social_globe_cities (id,country_code,label,latitude,longitude)
          select coalesce(max(id),0)+1,value->>'country_code',value->>'city',
            (value->>'latitude')::double precision,(value->>'longitude')::double precision
          from interoom_private.social_globe_cities returning id into city_ref;
      end if;
    elsif not exists(select 1 from interoom_private.social_globe_cities c where c.id=city_ref
      and c.country_code=value->>'country_code'
      and interoom_private.social_country_key(c.label)=interoom_private.social_country_key(value->>'city')) then
      raise exception 'The selected Globe city must match the institution city and country.' using errcode='22023';
    end if;
  end if;
  perform interoom_private.campus_admin_save(record_id,record_version,decision,city_ref,
    (value->>'latitude')::double precision,(value->>'longitude')::double precision,value->>'source_url');
  update public.institutions set
    proposed_latitude = case when decision <> 'verify' then (value->>'latitude')::double precision end,
    proposed_longitude = case when decision <> 'verify' then (value->>'longitude')::double precision end,
    proposed_source = case when decision <> 'verify' then value->>'source_url' end
  where id=record_id;
  return record_id;
end;
$$;

create function interoom_private.institution_admin_import(entries jsonb, apply_import boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  entry record;
  fields jsonb;
  identity_key text;
  seen text[] := array[]::text[];
  report jsonb := '[]'::jsonb;
  state text;
  issue text;
begin
  perform interoom_private.trust_require_admin();
  if jsonb_typeof(entries) is distinct from 'array' or pg_column_size(entries) > 256000
    or apply_import is null then raise exception 'Choose a valid import file.' using errcode='22023'; end if;
  if jsonb_array_length(entries) not between 1 and 100 then
    raise exception 'Import between 1 and 100 records at a time.' using errcode='22023'; end if;

  for entry in select row_data, row_number from jsonb_array_elements(entries) with ordinality as rows(row_data,row_number)
  loop
    issue := null;
    state := case when apply_import then 'accepted' else 'ready' end;
    begin
      fields := interoom_private.institution_fields(entry.row_data);
      identity_key := jsonb_build_array(fields->>'country_code',fields->>'kind',interoom_private.social_country_key(fields->>'name'),
        interoom_private.social_country_key(fields->>'city'),interoom_private.social_country_key(fields->>'campus'))::text;
      if identity_key = any(seen) or interoom_private.institution_duplicate(fields,null) then
        raise exception 'Duplicate institution.' using errcode='23505';
      end if;
      if apply_import then
        perform interoom_private.institution_admin_save(fields,null,null,'pending',false,null);
      end if;
      seen := array_append(seen,identity_key);
    exception when unique_violation then
      state := 'rejected'; issue := 'Duplicate institution.';
    when invalid_parameter_value then
      state := 'rejected'; issue := sqlerrm;
    end;
    report := report || jsonb_build_array(jsonb_build_object(
      'row',entry.row_number + 1,'name',left(entry.row_data->>'name',120),'status',state,'issue',issue));
  end loop;
  return report;
end;
$$;

create or replace function interoom_private.campus_admin_list(search_text text, pending_only boolean, page_number integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare term text := interoom_private.social_country_key(search_text);
begin
  perform interoom_private.trust_require_admin();
  if term is null or char_length(term) > 120 or pending_only is null
    or page_number is null or page_number not between 0 and 100000 then
    raise exception 'Invalid campus search.' using errcode = '22023';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(i) order by i.name,i.country_code,i.city,i.id)
    from (
      select i.id,i.name,i.kind,i.country_code,i.city,i.campus,i.listed,i.location_version,i.latitude,
        i.longitude,i.location_source,i.location_verified_at,i.city_id,c.label as city_label,c.region as city_region,
        i.proposed_latitude,i.proposed_longitude,i.proposed_source
      from public.institutions i left join interoom_private.social_globe_cities c on c.id=i.city_id
      where (not pending_only or i.location_verified_at is null)
        and (term='' or strpos(interoom_private.social_country_key(concat_ws(' ',i.name,i.city,i.campus,i.country_code)),term)>0)
      order by i.name,i.country_code,i.city,i.id limit 26 offset page_number::bigint*25
    ) i
  ),'[]'::jsonb);
end;
$$;

create function public.institution_admin_save(fields jsonb, institution_id uuid default null,
  expected_version integer default null, decision text default 'pending', source_reviewed boolean default false,
  selected_city integer default null) returns uuid language sql security invoker set search_path = '' as $$
  select interoom_private.institution_admin_save($1,$2,$3,$4,$5,$6);
$$;
create function public.institution_admin_import(entries jsonb, apply_import boolean default false)
returns jsonb language sql security invoker set search_path = '' as $$
  select interoom_private.institution_admin_import($1,$2);
$$;
revoke all on function interoom_private.institution_fields(jsonb), interoom_private.institution_duplicate(jsonb,uuid)
  from public, anon, authenticated;
revoke all on function public.institution_admin_save(jsonb,uuid,integer,text,boolean,integer),
  interoom_private.institution_admin_save(jsonb,uuid,integer,text,boolean,integer),
  public.institution_admin_import(jsonb,boolean), interoom_private.institution_admin_import(jsonb,boolean)
  from public, anon, authenticated;
grant execute on function public.institution_admin_save(jsonb,uuid,integer,text,boolean,integer),
  interoom_private.institution_admin_save(jsonb,uuid,integer,text,boolean,integer),
  public.institution_admin_import(jsonb,boolean), interoom_private.institution_admin_import(jsonb,boolean) to authenticated;

commit;
