begin;

-- This catalogue deliberately has no path to profiles, attendance or approval
-- data. Published coordinates and campus participation are institution metadata.
create function interoom_private.institution_directory(search_text text, page_number integer) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare term text := interoom_private.social_country_key(search_text);
begin
  if term is null or char_length(term)>120 or page_number is null or page_number not between 0 and 5000 then
    raise exception 'Invalid institution search.' using errcode='22023';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(i)-'rank' order by i.rank,i.name,i.city,i.id)
    from (
      select i.id,i.name,i.kind,i.city,i.campus,i.country_code,country.label as country,
        i.location_verified_at is not null as verified_location,
        case when i.location_verified_at is not null then i.city_id end as globe_city_id,
        c.room_id is not null as campus_enabled,
        case when interoom_private.social_country_key(i.name)=term then 0 else 1 end as rank
      from public.institutions i
      join interoom_private.social_globe_country_aliases country on country.code=i.country_code and country.alias=lower(i.country_code)
      left join interoom_private.campus_communities c on c.institution_id=i.id
      where i.listed and not exists (
        select 1 from regexp_split_to_table(term,'[[:space:]]+') word
        where strpos(interoom_private.social_country_key(concat_ws(' ',i.name,i.city,i.campus,country.label,i.country_code)),word)=0
          and not exists(select 1 from interoom_private.social_globe_country_aliases alias
            where alias.code=i.country_code and alias.alias=word)
      )
      order by rank,i.name,i.city,i.id limit 21 offset 20 * page_number
    ) i
  ),'[]'::jsonb);
end;
$$;

create function public.institution_directory(search_text text default '',page_number integer default 0)
returns jsonb language sql stable security definer set search_path = '' as $$
  select interoom_private.institution_directory($1,$2);
$$;
revoke all on function public.institution_directory(text,integer),interoom_private.institution_directory(text,integer)
  from public,anon,authenticated;
grant execute on function public.institution_directory(text,integer) to anon,authenticated;

commit;
