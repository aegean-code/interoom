begin;

-- Existing profiles store optional free text. Match whole country names and
-- codes without rewriting the profile or inferring a more precise location.
create function interoom_private.social_country_key(country text) returns text
language sql immutable strict parallel safe set search_path = '' as $$
  select lower(trim(regexp_replace(
    regexp_replace(regexp_replace(normalize(country, NFD), U&'[\0300-\036f]', '', 'g'), '[‘’ʼʻ]', chr(39), 'g'),
    '[[:space:] ]+', ' ', 'g'
  )));
$$;

create table interoom_private.social_globe_country_aliases (
  alias text primary key,
  code text not null check (code ~ '^[A-Z]{2}$'),
  label text not null
);
alter table interoom_private.social_globe_country_aliases enable row level security;
revoke all on interoom_private.social_globe_country_aliases from public, anon, authenticated;
create index social_globe_country_aliases_code_idx on interoom_private.social_globe_country_aliases (code);

-- ISO 3166-1 alpha-2 and alpha-3 codes, CLDR English names, and common names
-- found in free-text country fields. Ambiguous partial names are excluded.
with countries (code, alpha3, label, aliases) as (values
  ('AD', 'AND', 'Andorra', array['Principality of Andorra']),
  ('AE', 'ARE', 'United Arab Emirates', null),
  ('AF', 'AFG', 'Afghanistan', array['Islamic Republic of Afghanistan']),
  ('AG', 'ATG', 'Antigua & Barbuda', array['Antigua and Barbuda']),
  ('AI', 'AIA', 'Anguilla', null),
  ('AL', 'ALB', 'Albania', array['Republic of Albania']),
  ('AM', 'ARM', 'Armenia', array['Republic of Armenia']),
  ('AO', 'AGO', 'Angola', array['Republic of Angola']),
  ('AQ', 'ATA', 'Antarctica', null),
  ('AR', 'ARG', 'Argentina', array['Argentine Republic']),
  ('AS', 'ASM', 'American Samoa', null),
  ('AT', 'AUT', 'Austria', array['Republic of Austria']),
  ('AU', 'AUS', 'Australia', null),
  ('AW', 'ABW', 'Aruba', null),
  ('AX', 'ALA', 'Åland Islands', null),
  ('AZ', 'AZE', 'Azerbaijan', array['Republic of Azerbaijan']),
  ('BA', 'BIH', 'Bosnia & Herzegovina', array['Bosnia and Herzegovina', 'Republic of Bosnia and Herzegovina', 'Bosnia', 'Bosnia-Herzegovina']),
  ('BB', 'BRB', 'Barbados', null),
  ('BD', 'BGD', 'Bangladesh', array['People''s Republic of Bangladesh']),
  ('BE', 'BEL', 'Belgium', array['Kingdom of Belgium']),
  ('BF', 'BFA', 'Burkina Faso', null),
  ('BG', 'BGR', 'Bulgaria', array['Republic of Bulgaria']),
  ('BH', 'BHR', 'Bahrain', array['Kingdom of Bahrain']),
  ('BI', 'BDI', 'Burundi', array['Republic of Burundi']),
  ('BJ', 'BEN', 'Benin', array['Republic of Benin']),
  ('BL', 'BLM', 'St. Barthélemy', array['Saint Barthélemy']),
  ('BM', 'BMU', 'Bermuda', null),
  ('BN', 'BRN', 'Brunei', array['Brunei Darussalam']),
  ('BO', 'BOL', 'Bolivia', array['Bolivia, Plurinational State of', 'Plurinational State of Bolivia']),
  ('BQ', 'BES', 'Caribbean Netherlands', array['Bonaire, Sint Eustatius and Saba']),
  ('BR', 'BRA', 'Brazil', array['Federative Republic of Brazil']),
  ('BS', 'BHS', 'Bahamas', array['Commonwealth of the Bahamas']),
  ('BT', 'BTN', 'Bhutan', array['Kingdom of Bhutan']),
  ('BV', 'BVT', 'Bouvet Island', null),
  ('BW', 'BWA', 'Botswana', array['Republic of Botswana']),
  ('BY', 'BLR', 'Belarus', array['Republic of Belarus']),
  ('BZ', 'BLZ', 'Belize', null),
  ('CA', 'CAN', 'Canada', null),
  ('CC', 'CCK', 'Cocos (Keeling) Islands', null),
  ('CD', 'COD', 'Democratic Republic of the Congo', array['Congo - Kinshasa', 'Congo, The Democratic Republic of the', 'DR Congo', 'DRC', 'Congo-Kinshasa', 'Democratic Republic of Congo']),
  ('CF', 'CAF', 'Central African Republic', null),
  ('CG', 'COG', 'Republic of the Congo', array['Congo - Brazzaville', 'Congo-Brazzaville', 'Republic of Congo']),
  ('CH', 'CHE', 'Switzerland', array['Swiss Confederation']),
  ('CI', 'CIV', 'Côte d’Ivoire', array['Republic of Côte d''Ivoire', 'Ivory Coast']),
  ('CK', 'COK', 'Cook Islands', null),
  ('CL', 'CHL', 'Chile', array['Republic of Chile']),
  ('CM', 'CMR', 'Cameroon', array['Republic of Cameroon']),
  ('CN', 'CHN', 'China', array['People''s Republic of China']),
  ('CO', 'COL', 'Colombia', array['Republic of Colombia']),
  ('CR', 'CRI', 'Costa Rica', array['Republic of Costa Rica']),
  ('CU', 'CUB', 'Cuba', array['Republic of Cuba']),
  ('CV', 'CPV', 'Cape Verde', array['Cabo Verde', 'Republic of Cabo Verde']),
  ('CW', 'CUW', 'Curaçao', null),
  ('CX', 'CXR', 'Christmas Island', null),
  ('CY', 'CYP', 'Cyprus', array['Republic of Cyprus']),
  ('CZ', 'CZE', 'Czechia', array['Czech Republic']),
  ('DE', 'DEU', 'Germany', array['Federal Republic of Germany']),
  ('DJ', 'DJI', 'Djibouti', array['Republic of Djibouti']),
  ('DK', 'DNK', 'Denmark', array['Kingdom of Denmark']),
  ('DM', 'DMA', 'Dominica', array['Commonwealth of Dominica']),
  ('DO', 'DOM', 'Dominican Republic', null),
  ('DZ', 'DZA', 'Algeria', array['People''s Democratic Republic of Algeria']),
  ('EC', 'ECU', 'Ecuador', array['Republic of Ecuador']),
  ('EE', 'EST', 'Estonia', array['Republic of Estonia']),
  ('EG', 'EGY', 'Egypt', array['Arab Republic of Egypt']),
  ('EH', 'ESH', 'Western Sahara', null),
  ('ER', 'ERI', 'Eritrea', array['the State of Eritrea']),
  ('ES', 'ESP', 'Spain', array['Kingdom of Spain']),
  ('ET', 'ETH', 'Ethiopia', array['Federal Democratic Republic of Ethiopia']),
  ('FI', 'FIN', 'Finland', array['Republic of Finland']),
  ('FJ', 'FJI', 'Fiji', array['Republic of Fiji']),
  ('FK', 'FLK', 'Falkland Islands', array['Falkland Islands (Malvinas)']),
  ('FM', 'FSM', 'Micronesia', array['Micronesia, Federated States of', 'Federated States of Micronesia']),
  ('FO', 'FRO', 'Faroe Islands', null),
  ('FR', 'FRA', 'France', array['French Republic']),
  ('GA', 'GAB', 'Gabon', array['Gabonese Republic']),
  ('GB', 'GBR', 'United Kingdom', array['United Kingdom of Great Britain and Northern Ireland', 'UK', 'U.K.', 'Great Britain', 'Britain']),
  ('GD', 'GRD', 'Grenada', null),
  ('GE', 'GEO', 'Georgia', null),
  ('GF', 'GUF', 'French Guiana', null),
  ('GG', 'GGY', 'Guernsey', null),
  ('GH', 'GHA', 'Ghana', array['Republic of Ghana']),
  ('GI', 'GIB', 'Gibraltar', null),
  ('GL', 'GRL', 'Greenland', null),
  ('GM', 'GMB', 'Gambia', array['Republic of the Gambia']),
  ('GN', 'GIN', 'Guinea', array['Republic of Guinea']),
  ('GP', 'GLP', 'Guadeloupe', null),
  ('GQ', 'GNQ', 'Equatorial Guinea', array['Republic of Equatorial Guinea']),
  ('GR', 'GRC', 'Greece', array['Hellenic Republic']),
  ('GS', 'SGS', 'South Georgia & South Sandwich Islands', array['South Georgia and the South Sandwich Islands']),
  ('GT', 'GTM', 'Guatemala', array['Republic of Guatemala']),
  ('GU', 'GUM', 'Guam', null),
  ('GW', 'GNB', 'Guinea-Bissau', array['Republic of Guinea-Bissau']),
  ('GY', 'GUY', 'Guyana', array['Republic of Guyana']),
  ('HK', 'HKG', 'Hong Kong', array['Hong Kong SAR China', 'Hong Kong Special Administrative Region of China', 'Hong Kong SAR']),
  ('HM', 'HMD', 'Heard & McDonald Islands', array['Heard Island and McDonald Islands']),
  ('HN', 'HND', 'Honduras', array['Republic of Honduras']),
  ('HR', 'HRV', 'Croatia', array['Republic of Croatia']),
  ('HT', 'HTI', 'Haiti', array['Republic of Haiti']),
  ('HU', 'HUN', 'Hungary', null),
  ('ID', 'IDN', 'Indonesia', array['Republic of Indonesia']),
  ('IE', 'IRL', 'Ireland', array['Republic of Ireland']),
  ('IL', 'ISR', 'Israel', array['State of Israel']),
  ('IM', 'IMN', 'Isle of Man', null),
  ('IN', 'IND', 'India', array['Republic of India']),
  ('IO', 'IOT', 'British Indian Ocean Territory', null),
  ('IQ', 'IRQ', 'Iraq', array['Republic of Iraq']),
  ('IR', 'IRN', 'Iran', array['Iran, Islamic Republic of', 'Islamic Republic of Iran', 'Persia']),
  ('IS', 'ISL', 'Iceland', array['Republic of Iceland']),
  ('IT', 'ITA', 'Italy', array['Italian Republic']),
  ('JE', 'JEY', 'Jersey', null),
  ('JM', 'JAM', 'Jamaica', null),
  ('JO', 'JOR', 'Jordan', array['Hashemite Kingdom of Jordan']),
  ('JP', 'JPN', 'Japan', null),
  ('KE', 'KEN', 'Kenya', array['Republic of Kenya']),
  ('KG', 'KGZ', 'Kyrgyzstan', array['Kyrgyz Republic', 'Kirgizistan', 'Kirgizstan', 'Kırgızistan', 'Кыргызстан', 'Кыргыз Республикасы', 'Киргизия']),
  ('KH', 'KHM', 'Cambodia', array['Kingdom of Cambodia']),
  ('KI', 'KIR', 'Kiribati', array['Republic of Kiribati']),
  ('KM', 'COM', 'Comoros', array['Union of the Comoros']),
  ('KN', 'KNA', 'St. Kitts & Nevis', array['Saint Kitts and Nevis']),
  ('KP', 'PRK', 'North Korea', array['Korea, Democratic People''s Republic of', 'Democratic People''s Republic of Korea', 'DPRK']),
  ('KR', 'KOR', 'South Korea', array['Korea, Republic of', 'ROK', 'Republic of Korea']),
  ('KW', 'KWT', 'Kuwait', array['State of Kuwait']),
  ('KY', 'CYM', 'Cayman Islands', null),
  ('KZ', 'KAZ', 'Kazakhstan', array['Republic of Kazakhstan']),
  ('LA', 'LAO', 'Laos', array['Lao People''s Democratic Republic', 'Lao PDR']),
  ('LB', 'LBN', 'Lebanon', array['Lebanese Republic']),
  ('LC', 'LCA', 'St. Lucia', array['Saint Lucia']),
  ('LI', 'LIE', 'Liechtenstein', array['Principality of Liechtenstein']),
  ('LK', 'LKA', 'Sri Lanka', array['Democratic Socialist Republic of Sri Lanka']),
  ('LR', 'LBR', 'Liberia', array['Republic of Liberia']),
  ('LS', 'LSO', 'Lesotho', array['Kingdom of Lesotho']),
  ('LT', 'LTU', 'Lithuania', array['Republic of Lithuania']),
  ('LU', 'LUX', 'Luxembourg', array['Grand Duchy of Luxembourg']),
  ('LV', 'LVA', 'Latvia', array['Republic of Latvia']),
  ('LY', 'LBY', 'Libya', null),
  ('MA', 'MAR', 'Morocco', array['Kingdom of Morocco']),
  ('MC', 'MCO', 'Monaco', array['Principality of Monaco']),
  ('MD', 'MDA', 'Moldova', array['Moldova, Republic of', 'Republic of Moldova']),
  ('ME', 'MNE', 'Montenegro', null),
  ('MF', 'MAF', 'St. Martin', array['Saint Martin (French part)']),
  ('MG', 'MDG', 'Madagascar', array['Republic of Madagascar']),
  ('MH', 'MHL', 'Marshall Islands', array['Republic of the Marshall Islands']),
  ('MK', 'MKD', 'North Macedonia', array['Republic of North Macedonia', 'Macedonia']),
  ('ML', 'MLI', 'Mali', array['Republic of Mali']),
  ('MM', 'MMR', 'Myanmar', array['Myanmar (Burma)', 'Republic of Myanmar', 'Burma']),
  ('MN', 'MNG', 'Mongolia', null),
  ('MO', 'MAC', 'Macao', array['Macao SAR China', 'Macao Special Administrative Region of China', 'Macau', 'Macau SAR']),
  ('MP', 'MNP', 'Northern Mariana Islands', array['Commonwealth of the Northern Mariana Islands']),
  ('MQ', 'MTQ', 'Martinique', null),
  ('MR', 'MRT', 'Mauritania', array['Islamic Republic of Mauritania']),
  ('MS', 'MSR', 'Montserrat', null),
  ('MT', 'MLT', 'Malta', array['Republic of Malta']),
  ('MU', 'MUS', 'Mauritius', array['Republic of Mauritius']),
  ('MV', 'MDV', 'Maldives', array['Republic of Maldives']),
  ('MW', 'MWI', 'Malawi', array['Republic of Malawi']),
  ('MX', 'MEX', 'Mexico', array['United Mexican States']),
  ('MY', 'MYS', 'Malaysia', null),
  ('MZ', 'MOZ', 'Mozambique', array['Republic of Mozambique']),
  ('NA', 'NAM', 'Namibia', array['Republic of Namibia']),
  ('NC', 'NCL', 'New Caledonia', null),
  ('NE', 'NER', 'Niger', array['Republic of the Niger']),
  ('NF', 'NFK', 'Norfolk Island', null),
  ('NG', 'NGA', 'Nigeria', array['Federal Republic of Nigeria']),
  ('NI', 'NIC', 'Nicaragua', array['Republic of Nicaragua']),
  ('NL', 'NLD', 'Netherlands', array['Kingdom of the Netherlands', 'The Netherlands', 'Holland']),
  ('NO', 'NOR', 'Norway', array['Kingdom of Norway']),
  ('NP', 'NPL', 'Nepal', array['Federal Democratic Republic of Nepal']),
  ('NR', 'NRU', 'Nauru', array['Republic of Nauru']),
  ('NU', 'NIU', 'Niue', null),
  ('NZ', 'NZL', 'New Zealand', null),
  ('OM', 'OMN', 'Oman', array['Sultanate of Oman']),
  ('PA', 'PAN', 'Panama', array['Republic of Panama']),
  ('PE', 'PER', 'Peru', array['Republic of Peru']),
  ('PF', 'PYF', 'French Polynesia', null),
  ('PG', 'PNG', 'Papua New Guinea', array['Independent State of Papua New Guinea']),
  ('PH', 'PHL', 'Philippines', array['Republic of the Philippines', 'The Philippines']),
  ('PK', 'PAK', 'Pakistan', array['Islamic Republic of Pakistan']),
  ('PL', 'POL', 'Poland', array['Republic of Poland']),
  ('PM', 'SPM', 'St. Pierre & Miquelon', array['Saint Pierre and Miquelon']),
  ('PN', 'PCN', 'Pitcairn Islands', array['Pitcairn']),
  ('PR', 'PRI', 'Puerto Rico', null),
  ('PS', 'PSE', 'Palestine', array['Palestinian Territories', 'Palestine, State of', 'the State of Palestine', 'State of Palestine']),
  ('PT', 'PRT', 'Portugal', array['Portuguese Republic']),
  ('PW', 'PLW', 'Palau', array['Republic of Palau']),
  ('PY', 'PRY', 'Paraguay', array['Republic of Paraguay']),
  ('QA', 'QAT', 'Qatar', array['State of Qatar']),
  ('RE', 'REU', 'Réunion', null),
  ('RO', 'ROU', 'Romania', null),
  ('RS', 'SRB', 'Serbia', array['Republic of Serbia']),
  ('RU', 'RUS', 'Russia', array['Russian Federation', 'Россия']),
  ('RW', 'RWA', 'Rwanda', array['Rwandese Republic']),
  ('SA', 'SAU', 'Saudi Arabia', array['Kingdom of Saudi Arabia']),
  ('SB', 'SLB', 'Solomon Islands', null),
  ('SC', 'SYC', 'Seychelles', array['Republic of Seychelles']),
  ('SD', 'SDN', 'Sudan', array['Republic of the Sudan']),
  ('SE', 'SWE', 'Sweden', array['Kingdom of Sweden']),
  ('SG', 'SGP', 'Singapore', array['Republic of Singapore']),
  ('SH', 'SHN', 'St. Helena', array['Saint Helena, Ascension and Tristan da Cunha']),
  ('SI', 'SVN', 'Slovenia', array['Republic of Slovenia']),
  ('SJ', 'SJM', 'Svalbard & Jan Mayen', array['Svalbard and Jan Mayen']),
  ('SK', 'SVK', 'Slovakia', array['Slovak Republic']),
  ('SL', 'SLE', 'Sierra Leone', array['Republic of Sierra Leone']),
  ('SM', 'SMR', 'San Marino', array['Republic of San Marino']),
  ('SN', 'SEN', 'Senegal', array['Republic of Senegal']),
  ('SO', 'SOM', 'Somalia', array['Federal Republic of Somalia']),
  ('SR', 'SUR', 'Suriname', array['Republic of Suriname']),
  ('SS', 'SSD', 'South Sudan', array['Republic of South Sudan']),
  ('ST', 'STP', 'São Tomé & Príncipe', array['Sao Tome and Principe', 'Democratic Republic of Sao Tome and Principe']),
  ('SV', 'SLV', 'El Salvador', array['Republic of El Salvador']),
  ('SX', 'SXM', 'Sint Maarten', array['Sint Maarten (Dutch part)']),
  ('SY', 'SYR', 'Syria', array['Syrian Arab Republic']),
  ('SZ', 'SWZ', 'Eswatini', array['Kingdom of Eswatini', 'Swaziland']),
  ('TC', 'TCA', 'Turks & Caicos Islands', array['Turks and Caicos Islands']),
  ('TD', 'TCD', 'Chad', array['Republic of Chad']),
  ('TF', 'ATF', 'French Southern Territories', null),
  ('TG', 'TGO', 'Togo', array['Togolese Republic']),
  ('TH', 'THA', 'Thailand', array['Kingdom of Thailand']),
  ('TJ', 'TJK', 'Tajikistan', array['Republic of Tajikistan']),
  ('TK', 'TKL', 'Tokelau', null),
  ('TL', 'TLS', 'Timor-Leste', array['Democratic Republic of Timor-Leste', 'East Timor']),
  ('TM', 'TKM', 'Turkmenistan', null),
  ('TN', 'TUN', 'Tunisia', array['Republic of Tunisia']),
  ('TO', 'TON', 'Tonga', array['Kingdom of Tonga']),
  ('TR', 'TUR', 'Türkiye', array['Republic of Türkiye', 'Turkey', 'Republic of Turkey']),
  ('TT', 'TTO', 'Trinidad & Tobago', array['Trinidad and Tobago', 'Republic of Trinidad and Tobago']),
  ('TV', 'TUV', 'Tuvalu', null),
  ('TW', 'TWN', 'Taiwan', array['Taiwan, Province of China']),
  ('TZ', 'TZA', 'Tanzania', array['Tanzania, United Republic of', 'United Republic of Tanzania']),
  ('UA', 'UKR', 'Ukraine', null),
  ('UG', 'UGA', 'Uganda', array['Republic of Uganda']),
  ('UM', 'UMI', 'U.S. Outlying Islands', array['United States Minor Outlying Islands']),
  ('US', 'USA', 'United States', array['United States of America', 'U.S.', 'U.S.A.']),
  ('UY', 'URY', 'Uruguay', array['Eastern Republic of Uruguay']),
  ('UZ', 'UZB', 'Uzbekistan', array['Republic of Uzbekistan']),
  ('VA', 'VAT', 'Vatican City', array['Holy See (Vatican City State)', 'Holy See']),
  ('VC', 'VCT', 'St. Vincent & Grenadines', array['Saint Vincent and the Grenadines']),
  ('VE', 'VEN', 'Venezuela', array['Venezuela, Bolivarian Republic of', 'Bolivarian Republic of Venezuela']),
  ('VG', 'VGB', 'British Virgin Islands', array['Virgin Islands, British']),
  ('VI', 'VIR', 'U.S. Virgin Islands', array['Virgin Islands, U.S.', 'Virgin Islands of the United States']),
  ('VN', 'VNM', 'Vietnam', array['Viet Nam', 'Socialist Republic of Viet Nam']),
  ('VU', 'VUT', 'Vanuatu', array['Republic of Vanuatu']),
  ('WF', 'WLF', 'Wallis & Futuna', array['Wallis and Futuna']),
  ('WS', 'WSM', 'Samoa', array['Independent State of Samoa']),
  ('YE', 'YEM', 'Yemen', array['Republic of Yemen']),
  ('YT', 'MYT', 'Mayotte', null),
  ('ZA', 'ZAF', 'South Africa', array['Republic of South Africa']),
  ('ZM', 'ZMB', 'Zambia', array['Republic of Zambia']),
  ('ZW', 'ZWE', 'Zimbabwe', array['Republic of Zimbabwe'])
)
insert into interoom_private.social_globe_country_aliases (alias, code, label)
select distinct interoom_private.social_country_key(raw_alias), code, label
from countries
cross join lateral unnest(array[code, alpha3, label] || aliases) as names(raw_alias);

-- Shared eligibility and discovery settings for member cards and map counts.
-- Only the checked RPC implementations may call this helper.
create function interoom_private.social_member_peers(actor uuid)
returns table (
  id uuid, name text, avatar_path text, username text, country text, school text,
  bio text, interests text, languages text, discoverable boolean, allow_requests boolean
)
language sql stable set search_path = '' as $$
  select p.id, p.name, p.avatar_path, p.username, p.country, p.school,
    coalesce(d.bio, ''), coalesce(d.interests, ''), coalesce(d.languages, ''),
    coalesce(d.discoverable, true), coalesce(d.allow_requests, true)
  from public.profiles p
  join auth.users u on u.id = p.id
  left join public.member_details d on d.user_id = p.id
  where p.id <> actor
    and u.email_confirmed_at is not null
    and u.deleted_at is null
    and not coalesce(u.is_anonymous, false)
    and not interoom_private.dm_blocked(p.id);
$$;

create function interoom_private.social_directory_result(
  actor uuid, search_text text, section text, page_number integer, country_filter text
) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  term text := lower(trim(search_text));
  result jsonb;
begin
  if term is null or char_length(term) > 80 or section is null or section not in ('discover', 'friends', 'requests')
    or page_number is null or page_number < 0 or page_number > 100000 then
    raise exception 'Invalid search.' using errcode = '22023';
  end if;

  with visible as materialized (
    select p.*, v.school as verified_school,
      (coalesce(pref.allow_new_conversations, true) or exists (
        select 1 from public.dm_conversations c
        where c.user_low = least(actor, p.id) and c.user_high = greatest(actor, p.id)
      )) as can_message,
      case
        when f.status = 'accepted' then 'friends'
        when f.status = 'pending' and f.requester_id = actor then 'outgoing'
        when f.status = 'pending' then 'incoming'
        else 'none'
      end as relationship
    from interoom_private.social_member_peers(actor) p
    left join public.student_verifications v on v.user_id = p.id
    left join public.dm_preferences pref on pref.user_id = p.id
    left join public.friendships f on f.user_low = least(actor, p.id) and f.user_high = greatest(actor, p.id)
    where p.discoverable or f.status in ('pending', 'accepted')
  ), filtered as (
    select * from visible
    where ((section = 'discover' and discoverable)
      or (section = 'friends' and relationship = 'friends')
      or (section = 'requests' and relationship in ('incoming', 'outgoing')))
      and (term = '' or strpos(lower(concat_ws(' ', name, username, country, school, interests, languages)), ltrim(term, '@')) > 0)
      and (country_filter is null or interoom_private.social_country_key(country) in (
        select alias from interoom_private.social_globe_country_aliases where code = country_filter
      ))
  ), items as (
    select id, name, avatar_path, username, country, school, verified_school, bio, interests, languages, allow_requests, can_message, relationship
    from filtered
    order by case when relationship = 'incoming' then 0 else 1 end, lower(name), id
    limit 24 offset page_number::bigint * 24
  )
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(to_jsonb(i) order by case when relationship = 'incoming' then 0 else 1 end, lower(name), id) from items i), '[]'::jsonb),
    'total', (select count(*) from filtered),
    'incoming_count', (select count(*) from visible where relationship = 'incoming'),
    'friends_count', (select count(*) from visible where relationship = 'friends'),
    'own', coalesce(
      (select to_jsonb(d) - 'user_id' from public.member_details d where user_id = actor),
      jsonb_build_object('bio', '', 'interests', '', 'languages', '', 'discoverable', true, 'allow_requests', true)
    ) || jsonb_build_object('avatar_path', (select avatar_path from public.profiles where id = actor))
  ) into result;

  return result;
end;
$$;

create or replace function interoom_private.social_directory(search_text text default '', section text default 'discover', page_number integer default 0)
returns jsonb language sql stable security definer set search_path = '' as $$
  select interoom_private.social_directory_result(interoom_private.dm_require_member(), search_text, section, page_number, null);
$$;

create function interoom_private.social_country_directory(country_code text, search_text text, page_number integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := interoom_private.dm_require_member();
  code text := upper(trim(country_code));
begin
  if code is null or code !~ '^[A-Z]{2}$' then
    raise exception 'Invalid country.' using errcode = '22023';
  end if;
  return interoom_private.social_directory_result(actor, search_text, 'discover', page_number, code);
end;
$$;

create function interoom_private.social_globe_countries()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := interoom_private.dm_require_member();
  result jsonb;
begin
  select coalesce(jsonb_agg(to_jsonb(counts) order by counts.label, counts.code), '[]'::jsonb)
  into result
  from (
    select country.code, country.label, count(*) as count
    from interoom_private.social_member_peers(actor) p
    join interoom_private.social_globe_country_aliases country on country.alias = interoom_private.social_country_key(p.country)
    where p.discoverable
    group by country.code, country.label
  ) counts;
  return result;
end;
$$;

create function public.social_country_directory(country_code text, search_text text default '', page_number integer default 0)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select interoom_private.social_country_directory(country_code, search_text, page_number);
$$;

create function public.social_globe_countries()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select interoom_private.social_globe_countries();
$$;

revoke all on function
  interoom_private.social_country_key(text),
  interoom_private.social_member_peers(uuid),
  interoom_private.social_directory_result(uuid, text, text, integer, text),
  interoom_private.social_country_directory(text, text, integer),
  interoom_private.social_globe_countries(),
  public.social_country_directory(text, text, integer),
  public.social_globe_countries()
from public, anon, authenticated;
grant execute on function
  interoom_private.social_country_directory(text, text, integer),
  interoom_private.social_globe_countries(),
  public.social_country_directory(text, text, integer),
  public.social_globe_countries()
to authenticated;

commit;
