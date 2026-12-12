-- Stegbingo – databaseoppsett for Supabase (gratisplanen holder).
-- Kjør hele filen én gang i Supabase: SQL Editor → New query → lim inn → Run.
-- Filen kan kjøres på nytt senere; den oppdaterer funksjonene uten å slette data.
--
-- Sikkerhet: Tabellene kan ikke leses eller endres direkte med den offentlige nøkkelen.
-- Nettsiden bruker bare funksjonene under (sb_*). For å se et spill må man ha spill-id-en
-- (invitasjonslenken), og for å endre egne tall må man ha sin personlige nøkkel (token).
-- Formlene i sb_kost må være like som kost() i regler.js.

create table if not exists spill (
  id uuid primary key,
  navn text not null,
  lengde text not null check (lengde in ('sprint', 'uke')),
  storrelse int not null check (storrelse in (3, 4, 5)),
  kapplaas boolean not null default true,
  monster jsonb not null,
  startdato date not null,
  sluttdato date not null,
  tidssone text not null default 'Europe/Oslo',
  opprettet timestamptz not null default now()
);

create table if not exists rute (
  spill_id uuid not null references spill(id) on delete cascade,
  pos int not null,
  type text not null check (type in ('steg', 'int', 'km', 'dagsmal', 'fri')),
  niva int not null default 0,
  kapp boolean not null default false,
  primary key (spill_id, pos)
);

create table if not exists spiller (
  id uuid primary key default gen_random_uuid(),
  spill_id uuid not null references spill(id) on delete cascade,
  navn text not null,
  stegmal int not null,
  intmal int not null,
  token uuid not null default gen_random_uuid(),
  er_vert boolean not null default false,
  opprettet timestamptz not null default now()
);
create index if not exists spiller_spill on spiller(spill_id);

-- Én rad per spiller per dag. Garmin-synk (steg 4) skriver til samme tabell med kilde = 'garmin'.
create table if not exists dagsdata (
  spiller_id uuid not null references spiller(id) on delete cascade,
  dato date not null,
  steg int not null default 0,
  intmin int not null default 0,
  km numeric(6,2) not null default 0,
  kilde text not null default 'manuell' check (kilde in ('manuell', 'garmin')),
  oppdatert timestamptz not null default now(),
  primary key (spiller_id, dato)
);

create table if not exists avkryssing (
  spiller_id uuid not null references spiller(id) on delete cascade,
  spill_id uuid not null references spill(id) on delete cascade,
  pos int not null,
  tid timestamptz not null default now(),
  belop numeric not null default 0,
  konto text check (konto in ('steg', 'int', 'km')),
  primary key (spiller_id, pos)
);
create index if not exists avkryssing_spill on avkryssing(spill_id);

-- Ingen direkte tilgang til tabellene for nettleseren.
alter table spill enable row level security;
alter table rute enable row level security;
alter table spiller enable row level security;
alter table dagsdata enable row level security;
alter table avkryssing enable row level security;
revoke all on spill, rute, spiller, dagsdata, avkryssing from anon, authenticated;

-- ---------- Hjelpefunksjoner ----------

create or replace function sb_tider(s spill, out start_tid timestamptz, out slutt_tid timestamptz, out laas_tid timestamptz)
language sql immutable as $$
  select (s.startdato::timestamp at time zone s.tidssone),
         ((s.sluttdato + 1)::timestamp at time zone s.tidssone),
         ((s.sluttdato + 1)::timestamp at time zone s.tidssone) + interval '12 hours'
$$;

create or replace function sb_kost(p_type text, p_niva int, p_stegmal int, p_intmal int, out konto text, out belop numeric)
language plpgsql immutable as $$
declare
  p int;
begin
  if p_type = 'steg' then
    p := (array[40, 75, 125])[p_niva + 1];
    konto := 'steg'; belop := greatest(500, round(p_stegmal::numeric * p / 50000) * 500);
  elsif p_type = 'int' then
    p := (array[50, 100, 200])[p_niva + 1];
    konto := 'int'; belop := greatest(5, floor(p_intmal::numeric * p / 3500) * 5);
  elsif p_type = 'km' then
    p := (array[40, 80, 170])[p_niva + 1];
    konto := 'km'; belop := greatest(1, round(p_stegmal::numeric * 75 * p / 10000000));
  elsif p_type = 'dagsmal' and p_niva = 0 then
    konto := 'steg'; belop := greatest(500, round(p_stegmal::numeric * 150 / 50000) * 500);
  elsif p_type = 'dagsmal' then
    konto := 'int'; belop := greatest(5, floor(p_intmal::numeric * 150 / 3500) * 5);
  else
    konto := null; belop := 0;
  end if;
end $$;

create or replace function sb_sjekk_spiller(p_spiller_id uuid, p_token uuid) returns spiller
language plpgsql security definer set search_path = public as $$
declare
  sp spiller;
begin
  select * into sp from spiller where id = p_spiller_id and token = p_token;
  if not found then raise exception 'Ukjent spiller. Bruk din personlige lenke for å komme inn igjen.'; end if;
  return sp;
end $$;

create or replace function sb_sjekk_mal(p_stegmal int, p_intmal int) returns void
language plpgsql as $$
begin
  if p_stegmal is null or p_stegmal < 1000 or p_stegmal > 50000 then
    raise exception 'Stegmålet må være mellom 1 000 og 50 000.';
  end if;
  if p_intmal is null or p_intmal < 10 or p_intmal > 2000 then
    raise exception 'Ukemålet for intensitetsminutter må være mellom 10 og 2 000.';
  end if;
end $$;

-- Sletter spill som sluttet for mer enn 90 dager siden (lovet i personvernerklæringen).
create or replace function sb_rydd() returns void
language sql security definer set search_path = public as $$
  delete from spill where sluttdato < (now() - interval '90 days')::date;
$$;

-- Krysser av dagsmål-ruter spilleren har nådd.
create or replace function sb_dagsmal(sp spiller) returns void
language plpgsql security definer set search_path = public as $$
declare
  s spill;
  r record;
  k record;
begin
  select * into s from spill where id = sp.spill_id;
  for r in select * from rute where spill_id = s.id and type = 'dagsmal'
           and not exists (select 1 from avkryssing a where a.spiller_id = sp.id and a.pos = rute.pos) loop
    select * into k from sb_kost(r.type, r.niva, sp.stegmal, sp.intmal);
    if exists (select 1 from dagsdata d where d.spiller_id = sp.id and d.dato between s.startdato and s.sluttdato
               and (case when k.konto = 'steg' then d.steg else d.intmin end) >= k.belop) then
      insert into avkryssing (spiller_id, spill_id, pos, belop, konto) values (sp.id, s.id, r.pos, 0, null)
      on conflict do nothing;
    end if;
  end loop;
end $$;

-- ---------- Funksjoner nettsiden bruker ----------

create or replace function sb_opprett_spill(p_spill jsonb, p_ruter jsonb, p_navn text, p_stegmal int, p_intmal int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s spill;
  sp spiller;
  n int;
  dager int;
begin
  perform sb_rydd();
  perform sb_sjekk_mal(p_stegmal, p_intmal);
  if coalesce(trim(p_navn), '') = '' or length(p_navn) > 40 then raise exception 'Skriv inn et navn (maks 40 tegn).'; end if;
  n := (p_spill->>'storrelse')::int;
  dager := case p_spill->>'lengde' when 'sprint' then 3 when 'uke' then 7 end;
  if dager is null then raise exception 'Ugyldig spillengde.'; end if;
  if jsonb_array_length(p_ruter) <> n * n then raise exception 'Brettet har feil antall ruter.'; end if;
  if (p_spill->>'startdato')::date < (now() at time zone coalesce(p_spill->>'tidssone', 'Europe/Oslo'))::date - 1 then
    raise exception 'Startdatoen kan ikke være tilbake i tid.';
  end if;
  insert into spill (id, navn, lengde, storrelse, kapplaas, monster, startdato, sluttdato, tidssone)
  values (gen_random_uuid(), left(coalesce(nullif(trim(p_spill->>'navn'), ''), 'Stegbingo'), 60), p_spill->>'lengde', n,
          coalesce((p_spill->>'kapplaas')::boolean, true), p_spill->'monster',
          (p_spill->>'startdato')::date, (p_spill->>'startdato')::date + dager - 1,
          coalesce(p_spill->>'tidssone', 'Europe/Oslo'))
  returning * into s;
  insert into rute (spill_id, pos, type, niva, kapp)
  select s.id, (r->>'pos')::int, r->>'type', coalesce((r->>'niva')::int, 0), coalesce((r->>'kapp')::boolean, false)
  from jsonb_array_elements(p_ruter) r;
  if exists (select 1 from rute where spill_id = s.id and (pos < 0 or pos >= n * n)) then
    raise exception 'Brettet har ugyldige ruter.';
  end if;
  insert into spiller (spill_id, navn, stegmal, intmal, er_vert) values (s.id, trim(p_navn), p_stegmal, p_intmal, true)
  returning * into sp;
  return jsonb_build_object('spill_id', s.id, 'spiller_id', sp.id, 'token', sp.token);
end $$;

create or replace function sb_bli_med(p_spill_id uuid, p_navn text, p_stegmal int, p_intmal int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s spill;
  sp spiller;
begin
  select * into s from spill where id = p_spill_id for update;
  if not found then raise exception 'Fant ikke spillet.'; end if;
  perform sb_sjekk_mal(p_stegmal, p_intmal);
  if coalesce(trim(p_navn), '') = '' or length(p_navn) > 40 then raise exception 'Skriv inn et navn (maks 40 tegn).'; end if;
  if now() >= (sb_tider(s)).slutt_tid then raise exception 'Spillet er ferdig.'; end if;
  if (select count(*) from spiller where spill_id = s.id) >= 8 then raise exception 'Spillet er fullt (8 spillere).'; end if;
  insert into spiller (spill_id, navn, stegmal, intmal) values (s.id, trim(p_navn), p_stegmal, p_intmal) returning * into sp;
  return jsonb_build_object('spill_id', s.id, 'spiller_id', sp.id, 'token', sp.token);
end $$;

create or replace function sb_hent_spill(p_spill_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  s spill;
begin
  select * into s from spill where id = p_spill_id;
  if not found then raise exception 'Fant ikke spillet. Det kan være slettet (spill slettes 90 dager etter slutt).'; end if;
  return jsonb_build_object(
    'spill', jsonb_build_object('id', s.id, 'navn', s.navn, 'lengde', s.lengde, 'storrelse', s.storrelse,
             'kapplaas', s.kapplaas, 'monster', s.monster, 'startdato', s.startdato, 'sluttdato', s.sluttdato,
             'tidssone', s.tidssone),
    'ruter', coalesce((select jsonb_agg(jsonb_build_object('pos', pos, 'type', type, 'niva', niva, 'kapp', kapp) order by pos)
                       from rute where spill_id = s.id), '[]'),
    'spillere', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'navn', navn, 'stegmal', stegmal, 'intmal', intmal,
                          'er_vert', er_vert) order by opprettet) from spiller where spill_id = s.id), '[]'),
    'dagsdata', coalesce((select jsonb_agg(jsonb_build_object('spiller_id', d.spiller_id, 'dato', d.dato, 'steg', d.steg,
                          'intmin', d.intmin, 'km', d.km, 'kilde', d.kilde,
                          'oppdatert', to_char(d.oppdatert at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))
                          from dagsdata d join spiller p on p.id = d.spiller_id where p.spill_id = s.id), '[]'),
    'avkryssinger', coalesce((select jsonb_agg(jsonb_build_object('spiller_id', spiller_id, 'pos', pos, 'belop', belop,
                          'konto', konto, 'tid', to_char(tid at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) order by tid)
                          from avkryssing where spill_id = s.id), '[]'),
    'naa', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
end $$;

create or replace function sb_endre_mal(p_spiller_id uuid, p_token uuid, p_stegmal int, p_intmal int) returns void
language plpgsql security definer set search_path = public as $$
declare
  sp spiller;
  s spill;
begin
  sp := sb_sjekk_spiller(p_spiller_id, p_token);
  perform sb_sjekk_mal(p_stegmal, p_intmal);
  select * into s from spill where id = sp.spill_id;
  if now() >= (sb_tider(s)).start_tid then raise exception 'Målene er låst fordi spillet har startet.'; end if;
  update spiller set stegmal = p_stegmal, intmal = p_intmal where id = sp.id;
end $$;

create or replace function sb_endre_navn(p_spiller_id uuid, p_token uuid, p_navn text) returns void
language plpgsql security definer set search_path = public as $$
declare
  sp spiller;
begin
  sp := sb_sjekk_spiller(p_spiller_id, p_token);
  if coalesce(trim(p_navn), '') = '' or length(p_navn) > 40 then raise exception 'Skriv inn et navn (maks 40 tegn).'; end if;
  update spiller set navn = trim(p_navn) where id = sp.id;
end $$;

create or replace function sb_lagre_dag(p_spiller_id uuid, p_token uuid, p_dato date, p_steg int, p_intmin int, p_km numeric) returns void
language plpgsql security definer set search_path = public as $$
declare
  sp spiller;
  s spill;
  t record;
begin
  sp := sb_sjekk_spiller(p_spiller_id, p_token);
  select * into s from spill where id = sp.spill_id;
  select * into t from sb_tider(s);
  if now() >= t.laas_tid then raise exception 'Resultatet er låst.'; end if;
  if p_dato < s.startdato or p_dato > s.sluttdato then raise exception 'Datoen er utenfor spillet.'; end if;
  if p_dato > (now() at time zone s.tidssone)::date then raise exception 'Du kan ikke registrere en dag som ikke har kommet ennå.'; end if;
  if p_steg is null or p_steg < 0 or p_steg > 150000 or p_intmin is null or p_intmin < 0 or p_intmin > 1440
     or p_km is null or p_km < 0 or p_km > 300 then
    raise exception 'Tallene ser ikke riktige ut.';
  end if;
  insert into dagsdata (spiller_id, dato, steg, intmin, km, kilde, oppdatert)
  values (sp.id, p_dato, p_steg, p_intmin, round(p_km, 2), 'manuell', now())
  on conflict (spiller_id, dato) do update
    set steg = excluded.steg, intmin = excluded.intmin, km = excluded.km, kilde = 'manuell', oppdatert = now();
  if now() >= t.start_tid then perform sb_dagsmal(sp); end if;
end $$;

create or replace function sb_kryss(p_spiller_id uuid, p_token uuid, p_pos int) returns void
language plpgsql security definer set search_path = public as $$
declare
  sp spiller;
  s spill;
  r rute;
  t record;
  k record;
  forste avkryssing;
  inn numeric;
  ut numeric;
begin
  sp := sb_sjekk_spiller(p_spiller_id, p_token);
  select * into s from spill where id = sp.spill_id;
  select * into t from sb_tider(s);
  if now() < t.start_tid then raise exception 'Spillet har ikke startet ennå.'; end if;
  if now() >= t.laas_tid then raise exception 'Spillet er ferdig.'; end if;
  -- Låser ruten så to samtidige avkryssinger av en kapp-rute ikke begge går gjennom.
  select * into r from rute where spill_id = s.id and pos = p_pos for update;
  if not found then raise exception 'Fant ikke ruten.'; end if;
  if r.type = 'fri' then raise exception 'Fri-ruten er allerede din.'; end if;
  if r.type = 'dagsmal' then raise exception 'Dagsmål-ruter krysses av automatisk når du når grensen på én dag.'; end if;
  if exists (select 1 from avkryssing where spiller_id = sp.id and pos = p_pos) then
    raise exception 'Du har allerede krysset av denne ruten.';
  end if;
  if r.kapp and s.kapplaas then
    select * into forste from avkryssing where spill_id = s.id and pos = p_pos order by tid limit 1;
    if found and forste.spiller_id <> sp.id and now() < forste.tid + interval '6 hours' then
      raise exception 'Kapp-ruten er låst til %.', to_char((forste.tid + interval '6 hours') at time zone s.tidssone, 'DD.MM. HH24:MI');
    end if;
  end if;
  select * into k from sb_kost(r.type, r.niva, sp.stegmal, sp.intmal);
  select coalesce(sum(case k.konto when 'steg' then steg when 'int' then intmin else km end), 0) into inn
    from dagsdata where spiller_id = sp.id and dato between s.startdato and s.sluttdato;
  select coalesce(sum(belop), 0) into ut from avkryssing where spiller_id = sp.id and konto = k.konto;
  if inn - ut < k.belop then raise exception 'Du har ikke nok på kontoen ennå.'; end if;
  insert into avkryssing (spiller_id, spill_id, pos, belop, konto) values (sp.id, s.id, p_pos, k.belop, k.konto);
end $$;

-- Spilleren melder seg ut og alle dataene deres slettes.
create or replace function sb_slett_spiller(p_spiller_id uuid, p_token uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  sp spiller;
begin
  sp := sb_sjekk_spiller(p_spiller_id, p_token);
  delete from spiller where id = sp.id;
end $$;

-- Bare disse funksjonene kan kalles fra nettsiden.
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function sb_opprett_spill(jsonb, jsonb, text, int, int) to anon, authenticated;
grant execute on function sb_bli_med(uuid, text, int, int) to anon, authenticated;
grant execute on function sb_hent_spill(uuid) to anon, authenticated;
grant execute on function sb_endre_mal(uuid, uuid, int, int) to anon, authenticated;
grant execute on function sb_endre_navn(uuid, uuid, text) to anon, authenticated;
grant execute on function sb_lagre_dag(uuid, uuid, date, int, int, numeric) to anon, authenticated;
grant execute on function sb_kryss(uuid, uuid, int) to anon, authenticated;
grant execute on function sb_slett_spiller(uuid, uuid) to anon, authenticated;
