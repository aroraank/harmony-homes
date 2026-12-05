-- Harmony Homes — local advertisements (Home banner + one-time pop-up + advertiser preview logins)
--
-- Purely ADDITIVE: new tables, new functions and two new storage policies. No existing table, function
-- or policy is changed, so every screen that works today keeps working. Safe to run more than once.
--
--   * Members never read the ad tables directly; everything goes through the security definer RPCs below,
--     so fees and referral commission stay visible to admins only.
--   * An advertiser login is NOT a membership (same idea as a gate login): it can see its own ads and
--     view counts, and nothing else about the society.
--   * No money is moved here. Ad fees and referral commission are recorded in the ledger with the
--     existing screens; this module only remembers what is owed and whether it was settled.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table if not exists public.ad_settings (
  society_id uuid primary key references public.societies(id) on delete cascade,
  enabled boolean not null default true,
  contact_name text check (contact_name is null or char_length(contact_name) <= 60),
  contact_phone text check (contact_phone is null or contact_phone ~ '^[6-9][0-9]{9}$'),
  commission_percent int not null default 20 check (commission_percent between 0 and 50),
  rotate_seconds int not null default 6 check (rotate_seconds between 3 and 60),
  updated_at timestamptz not null default now()
);

create table if not exists public.advertisers (
  id uuid primary key default gen_random_uuid(),
  society_id uuid not null references public.societies(id) on delete cascade,
  business_name text not null check (char_length(business_name) between 2 and 60),
  category text not null check (category in
    ('grocery', 'daily_use', 'electrician', 'plumber', 'carpenter', 'builder', 'bank', 'credit_card', 'other')),
  contact_name text check (contact_name is null or char_length(contact_name) <= 60),
  phone text check (phone is null or phone ~ '^[6-9][0-9]{9}$'),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists advertisers_society_idx on public.advertisers(society_id);

create table if not exists public.ads (
  id uuid primary key default gen_random_uuid(),
  society_id uuid not null references public.societies(id) on delete cascade,
  advertiser_id uuid not null references public.advertisers(id) on delete cascade,
  title text not null check (char_length(title) between 2 and 60),
  body text check (body is null or char_length(body) <= 160),
  image_path text check (image_path is null or char_length(image_path) <= 300),
  start_date date not null,
  end_date date not null,
  daily_from time,
  daily_to time,
  weight int not null default 1 check (weight between 1 and 3),
  popup boolean not null default true,
  popup_version int not null default 1,
  status text not null default 'draft' check (status in ('draft', 'published', 'paused', 'removed')),
  fee_paise bigint check (fee_paise is null or fee_paise between 0 and 100000000),
  referrer_unit_id uuid references public.units(id) on delete set null,
  commission_percent int check (commission_percent is null or commission_percent between 0 and 50),
  commission_choice text check (commission_choice is null or commission_choice in ('adjust', 'society')),
  commission_settled_at timestamptz,
  commission_settled_by uuid references public.profiles(id),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  check (end_date >= start_date),
  check ((daily_from is null) = (daily_to is null))
);
create index if not exists ads_society_idx on public.ads(society_id, status, end_date);

-- one row per ad, person and day: enough for "how many flats saw it", without tracking every app open
create table if not exists public.ad_views (
  ad_id uuid not null references public.ads(id) on delete cascade,
  society_id uuid not null references public.societies(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  unit_id uuid references public.units(id) on delete set null,
  viewed_on date not null,
  primary key (ad_id, user_id, viewed_on)
);

create table if not exists public.ad_popup_seen (
  ad_id uuid not null references public.ads(id) on delete cascade,
  society_id uuid not null references public.societies(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  version int not null,
  seen_at timestamptz not null default now(),
  primary key (ad_id, user_id)
);

create table if not exists public.advertiser_logins (
  id uuid primary key default gen_random_uuid(),
  society_id uuid not null references public.societies(id) on delete cascade,
  advertiser_id uuid not null references public.advertisers(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'disabled')),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id),
  disabled_at timestamptz
);
create unique index if not exists advertiser_logins_one_per_user on public.advertiser_logins(user_id);
create index if not exists advertiser_logins_adv_idx on public.advertiser_logins(advertiser_id);

-- RLS on, no policies and no grants: clients cannot touch these tables except through the functions below.
do $$
declare t text;
begin
  foreach t in array array['ad_settings', 'advertisers', 'ads', 'ad_views', 'ad_popup_seen', 'advertiser_logins'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('drop trigger if exists zz_view_only_guard on public.%I', t);
    execute format('create trigger zz_view_only_guard before insert or update or delete on public.%I
                    for each statement execute function public.block_view_only_writes()', t);
  end loop;
  foreach t in array array['ad_settings', 'advertisers', 'ads', 'advertiser_logins'] loop
    execute format('drop trigger if exists audit_%s on public.%I', t, t);
    execute format('create trigger audit_%s after insert or update or delete on public.%I
                    for each row execute function public.audit_trigger()', t, t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
-- Is this ad on air right now (IST)? A daily window may run over midnight, e.g. 20:00 to 02:00.
create or replace function public._ad_live(a public.ads) returns boolean
language sql stable set search_path = public as $$
  select a.status = 'published'
     and public.ist_today() between a.start_date and a.end_date
     and (a.daily_from is null
          or case when a.daily_from <= a.daily_to
                  then (now() at time zone 'Asia/Kolkata')::time >= a.daily_from
                   and (now() at time zone 'Asia/Kolkata')::time <  a.daily_to
                  else (now() at time zone 'Asia/Kolkata')::time >= a.daily_from
                    or (now() at time zone 'Asia/Kolkata')::time <  a.daily_to
             end)
$$;

-- the advertiser this login belongs to (only while active and after the first PIN change)
create or replace function public._my_advertiser() returns uuid
language sql stable security definer set search_path = public as $$
  select l.advertiser_id from advertiser_logins l join profiles p on p.id = l.user_id
   where l.user_id = auth.uid() and l.status = 'active' and not p.must_change_password
$$;

create or replace function public._ad_contact(p_society uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  with s as (select contact_name, contact_phone from ad_settings where society_id = p_society),
  sa as (
    select p.full_name, p.phone from memberships m join profiles p on p.id = m.user_id
     where m.society_id = p_society and m.role = 'super_admin' and m.status = 'active'
     order by (p.phone is null), m.created_at limit 1)
  select jsonb_build_object(
    'name',  coalesce((select contact_name from s),  (select full_name from sa)),
    'phone', coalesce((select contact_phone from s), (select phone from sa)))
$$;

-- ---------------------------------------------------------------------------
-- Members: what to show on Home
-- ---------------------------------------------------------------------------
create or replace function public.ad_board(p_society uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s record; v_ads jsonb;
begin
  if not public.is_member(p_society) then
    raise exception using errcode = '42501', message = 'You do not have permission to do this.';
  end if;
  select * into s from ad_settings where society_id = p_society;
  if found and not s.enabled then
    return jsonb_build_object('enabled', false, 'ads', '[]'::jsonb);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', a.id, 'title', a.title, 'body', a.body, 'image_path', a.image_path,
           'business_name', v.business_name, 'category', v.category, 'phone', v.phone, 'weight', a.weight,
           'popup_pending', a.popup and not exists (
              select 1 from ad_popup_seen x
               where x.ad_id = a.id and x.user_id = auth.uid() and x.version >= a.popup_version)
         ) order by a.published_at, a.id), '[]'::jsonb)
    into v_ads
    from ads a join advertisers v on v.id = a.advertiser_id
   where a.society_id = p_society and public._ad_live(a);
  return jsonb_build_object(
    'enabled', true,
    'contact', public._ad_contact(p_society),
    'commission_percent', coalesce(s.commission_percent, 20),
    'rotate_seconds', coalesce(s.rotate_seconds, 6),
    'ads', v_ads);
end $$;

create or replace function public.ad_record_view(p_ad_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a public.ads; v_unit uuid;
begin
  select * into a from ads where id = p_ad_id;
  if not found or not public.is_member(a.society_id) or not public._ad_live(a) then return; end if;
  select unit_id into v_unit from memberships
   where society_id = a.society_id and user_id = auth.uid() and status = 'active' limit 1;
  insert into ad_views (ad_id, society_id, user_id, unit_id, viewed_on)
  values (a.id, a.society_id, auth.uid(), v_unit, public.ist_today())
  on conflict do nothing;
end $$;

create or replace function public.ad_popup_closed(p_ad_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a public.ads;
begin
  select * into a from ads where id = p_ad_id;
  if not found or not public.is_member(a.society_id) then return; end if;
  insert into ad_popup_seen (ad_id, society_id, user_id, version)
  values (a.id, a.society_id, auth.uid(), a.popup_version)
  on conflict (ad_id, user_id) do update set version = excluded.version, seen_at = now();
end $$;

-- ---------------------------------------------------------------------------
-- Admin (needs the "manage_settings" permission)
-- ---------------------------------------------------------------------------
create or replace function public.ad_admin_overview(p_society uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s record; v_advertisers jsonb; v_ads jsonb;
begin
  perform public.assert_perm(p_society, 'manage_settings');
  select * into s from ad_settings where society_id = p_society;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', v.id, 'business_name', v.business_name, 'category', v.category,
           'contact_name', v.contact_name, 'phone', v.phone,
           'logins', (select coalesce(jsonb_agg(jsonb_build_object(
                        'id', l.id, 'status', l.status, 'full_name', p.full_name,
                        'must_change_password', p.must_change_password) order by l.created_at), '[]'::jsonb)
                        from advertiser_logins l join profiles p on p.id = l.user_id where l.advertiser_id = v.id)
         ) order by lower(v.business_name)), '[]'::jsonb)
    into v_advertisers from advertisers v where v.society_id = p_society;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', a.id, 'advertiser_id', a.advertiser_id, 'business_name', v.business_name, 'category', v.category,
           'phone', v.phone, 'title', a.title, 'body', a.body, 'image_path', a.image_path,
           'start_date', a.start_date, 'end_date', a.end_date,
           'daily_from', to_char(a.daily_from, 'HH24:MI'), 'daily_to', to_char(a.daily_to, 'HH24:MI'),
           'weight', a.weight, 'popup', a.popup, 'status', a.status, 'live', public._ad_live(a),
           'expired', a.end_date < public.ist_today(),
           'fee_paise', a.fee_paise, 'referrer_unit_id', a.referrer_unit_id, 'referrer_unit_code', u.code,
           'commission_percent', a.commission_percent, 'commission_choice', a.commission_choice,
           'commission_paise', case when a.referrer_unit_id is not null
                                    then coalesce(a.fee_paise, 0) * coalesce(a.commission_percent, 0) / 100 else 0 end,
           'commission_settled_at', a.commission_settled_at,
           -- the fee is booked with the existing record_adjustment() under the key 'ad-fee-<ad id>', so only once
           'fee_recorded', exists (select 1 from ledger_entries e
                                    where e.society_id = a.society_id and e.idempotency_key = 'ad-fee-' || a.id::text),
           'flats_seen', (select count(distinct x.unit_id) from ad_views x where x.ad_id = a.id),
           'people_seen', (select count(distinct x.user_id) from ad_views x where x.ad_id = a.id)
         ) order by a.created_at desc), '[]'::jsonb)
    into v_ads
    from ads a join advertisers v on v.id = a.advertiser_id left join units u on u.id = a.referrer_unit_id
   where a.society_id = p_society and a.status <> 'removed';
  return jsonb_build_object(
    'settings', jsonb_build_object(
      'enabled', coalesce(s.enabled, true), 'contact_name', s.contact_name, 'contact_phone', s.contact_phone,
      'commission_percent', coalesce(s.commission_percent, 20), 'rotate_seconds', coalesce(s.rotate_seconds, 6)),
    'default_contact', public._ad_contact(p_society),
    'advertisers', v_advertisers, 'ads', v_ads);
end $$;

create or replace function public.ad_save_settings(
  p_society uuid, p_enabled boolean, p_contact_name text, p_contact_phone text,
  p_commission_percent int, p_rotate_seconds int
) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_perm(p_society, 'manage_settings');
  if p_commission_percent is null or p_commission_percent not between 0 and 50 then
    raise exception using errcode = 'P0001', message = 'Commission must be between 0 and 50 percent.';
  end if;
  if p_rotate_seconds is null or p_rotate_seconds not between 3 and 60 then
    raise exception using errcode = 'P0001', message = 'Rotation must be between 3 and 60 seconds.';
  end if;
  insert into ad_settings (society_id, enabled, contact_name, contact_phone, commission_percent, rotate_seconds)
  values (p_society, coalesce(p_enabled, true), left(public.clean_text(p_contact_name), 60),
          public.norm_phone(p_contact_phone), p_commission_percent, p_rotate_seconds)
  on conflict (society_id) do update set enabled = excluded.enabled, contact_name = excluded.contact_name,
    contact_phone = excluded.contact_phone, commission_percent = excluded.commission_percent,
    rotate_seconds = excluded.rotate_seconds, updated_at = now();
end $$;

create or replace function public.ad_save_advertiser(
  p_society uuid, p_id uuid, p_business_name text, p_category text, p_contact_name text, p_phone text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_name text := public.clean_text(p_business_name);
begin
  perform public.assert_perm(p_society, 'manage_settings');
  if char_length(coalesce(v_name, '')) not between 2 and 60 then
    raise exception using errcode = 'P0001', message = 'Enter the business name (2 to 60 letters).';
  end if;
  if p_category is null or p_category not in
     ('grocery', 'daily_use', 'electrician', 'plumber', 'carpenter', 'builder', 'bank', 'credit_card', 'other') then
    raise exception using errcode = 'P0001', message = 'Choose a category.';
  end if;
  if p_id is null then
    insert into advertisers (society_id, business_name, category, contact_name, phone, created_by)
    values (p_society, v_name, p_category, left(public.clean_text(p_contact_name), 60),
            public.norm_phone(p_phone), auth.uid())
    returning id into v_id;
  else
    update advertisers set business_name = v_name, category = p_category,
           contact_name = left(public.clean_text(p_contact_name), 60), phone = public.norm_phone(p_phone),
           updated_at = now()
     where id = p_id and society_id = p_society
    returning id into v_id;
    if v_id is null then raise exception using errcode = 'P0001', message = 'Advertiser not found.'; end if;
  end if;
  return v_id;
end $$;

-- p_ad keys: advertiser_id, title, body, image_path, start_date, end_date, daily_from, daily_to,
--            weight, popup, fee_paise, referrer_unit_id, commission_choice
create or replace function public.ad_save(p_society uuid, p_id uuid, p_ad jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  old public.ads;
  v_adv uuid := public.try_uuid(p_ad ->> 'advertiser_id');
  v_title text := public.clean_text(p_ad ->> 'title');
  v_body text := public.clean_text(p_ad ->> 'body');
  v_img text := nullif(p_ad ->> 'image_path', '');
  v_start date := nullif(p_ad ->> 'start_date', '')::date;
  v_end date := nullif(p_ad ->> 'end_date', '')::date;
  v_from time := nullif(p_ad ->> 'daily_from', '')::time;
  v_to time := nullif(p_ad ->> 'daily_to', '')::time;
  v_weight int := coalesce(nullif(p_ad ->> 'weight', '')::int, 1);
  v_fee bigint := nullif(p_ad ->> 'fee_paise', '')::bigint;
  v_ref uuid := public.try_uuid(p_ad ->> 'referrer_unit_id');
  v_choice text := nullif(p_ad ->> 'commission_choice', '');
  v_pct int;
  v_id uuid;
begin
  perform public.assert_perm(p_society, 'manage_settings');
  if p_id is not null then
    select * into old from ads where id = p_id and society_id = p_society and status <> 'removed' for update;
    if not found then raise exception using errcode = 'P0001', message = 'Advertisement not found.'; end if;
  end if;
  if not exists (select 1 from advertisers where id = v_adv and society_id = p_society) then
    raise exception using errcode = 'P0001', message = 'Choose an advertiser.';
  end if;
  if char_length(coalesce(v_title, '')) not between 2 and 60 then
    raise exception using errcode = 'P0001', message = 'Enter a headline (2 to 60 letters).';
  end if;
  if char_length(coalesce(v_body, '')) > 160 then
    raise exception using errcode = 'P0001', message = 'Keep the text under 160 letters.';
  end if;
  if v_start is null or v_end is null or v_end < v_start then
    raise exception using errcode = 'P0001', message = 'Choose a start date and an end date on or after it.';
  end if;
  if (v_from is null) <> (v_to is null) or v_from = v_to then
    raise exception using errcode = 'P0001', message = 'Give both a from and a to time, or leave both empty.';
  end if;
  if v_weight not between 1 and 3 then
    raise exception using errcode = 'P0001', message = 'Invalid frequency.';
  end if;
  if v_img is not null and v_img not like p_society::text || '/ads/' || v_adv::text || '/%' then
    raise exception using errcode = 'P0001', message = 'Invalid file.';
  end if;
  if v_fee is not null and v_fee not between 0 and 100000000 then
    raise exception using errcode = 'P0001', message = 'Invalid fee.';
  end if;
  if v_ref is not null and not exists (select 1 from units where id = v_ref and society_id = p_society) then
    raise exception using errcode = 'P0001', message = 'Flat not found.';
  end if;
  if v_ref is null then
    v_choice := null;
  else
    v_choice := coalesce(v_choice, 'adjust');
    if v_choice not in ('adjust', 'society') then
      raise exception using errcode = 'P0001', message = 'Invalid commission choice.';
    end if;
    -- the percentage is fixed when the referrer is first recorded; later setting changes do not rewrite it
    v_pct := coalesce(case when old.referrer_unit_id = v_ref then old.commission_percent end,
                      (select commission_percent from ad_settings where society_id = p_society), 20);
  end if;
  if old.commission_settled_at is not null
     and (old.fee_paise is distinct from v_fee or old.referrer_unit_id is distinct from v_ref
          or old.commission_choice is distinct from v_choice) then
    raise exception using errcode = 'P0001', message = 'The commission is already settled; fee and referrer can no longer change.';
  end if;

  if p_id is null then
    insert into ads (society_id, advertiser_id, title, body, image_path, start_date, end_date, daily_from, daily_to,
                     weight, popup, fee_paise, referrer_unit_id, commission_percent, commission_choice, created_by)
    values (p_society, v_adv, v_title, v_body, v_img, v_start, v_end, v_from, v_to, v_weight,
            coalesce((p_ad ->> 'popup')::boolean, true), v_fee, v_ref, v_pct, v_choice, auth.uid())
    returning id into v_id;
  else
    update ads set advertiser_id = v_adv, title = v_title, body = v_body, image_path = v_img, start_date = v_start,
           end_date = v_end, daily_from = v_from, daily_to = v_to, weight = v_weight,
           popup = coalesce((p_ad ->> 'popup')::boolean, true), fee_paise = v_fee, referrer_unit_id = v_ref,
           commission_percent = v_pct, commission_choice = v_choice, updated_at = now()
     where id = p_id
    returning id into v_id;
  end if;
  return v_id;
end $$;

create or replace function public.ad_set_status(p_ad_id uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare a public.ads;
begin
  select * into a from ads where id = p_ad_id for update;
  if not found or a.status = 'removed' then raise exception using errcode = 'P0001', message = 'Advertisement not found.'; end if;
  perform public.assert_perm(a.society_id, 'manage_settings');
  if p_status is null or p_status not in ('published', 'paused', 'removed') then
    raise exception using errcode = 'P0001', message = 'Invalid status.';
  end if;
  if p_status = 'published' and a.end_date < public.ist_today() then
    raise exception using errcode = 'P0001', message = 'The end date has passed. Edit the dates first.';
  end if;
  update ads set status = p_status, updated_at = now(),
         published_at = case when p_status = 'published' then coalesce(published_at, now()) else published_at end
   where id = a.id;
end $$;

create or replace function public.ad_show_popup_again(p_ad_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a public.ads;
begin
  select * into a from ads where id = p_ad_id for update;
  if not found or a.status = 'removed' then raise exception using errcode = 'P0001', message = 'Advertisement not found.'; end if;
  perform public.assert_perm(a.society_id, 'manage_settings');
  update ads set popup = true, popup_version = popup_version + 1, updated_at = now() where id = a.id;
end $$;

create or replace function public.ad_settle_commission(p_ad_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a public.ads;
begin
  select * into a from ads where id = p_ad_id for update;
  if not found then raise exception using errcode = 'P0001', message = 'Advertisement not found.'; end if;
  perform public.assert_perm(a.society_id, 'manage_settings');
  if a.referrer_unit_id is null or coalesce(a.fee_paise, 0) = 0 then
    raise exception using errcode = 'P0001', message = 'No commission is due on this advertisement.';
  end if;
  if a.commission_settled_at is not null then
    raise exception using errcode = 'P0001', message = 'Already settled.';
  end if;
  update ads set commission_settled_at = now(), commission_settled_by = auth.uid(), updated_at = now() where id = a.id;
end $$;

-- ---------------------------------------------------------------------------
-- Advertiser logins (created by the admin-users Edge Function)
-- ---------------------------------------------------------------------------
create or replace function public._create_advertiser_login(
  p_actor uuid, p_user uuid, p_advertiser uuid, p_name text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v record; v_id uuid;
begin
  perform public._act_as(p_actor);
  select * into v from advertisers where id = p_advertiser;
  if not found then raise exception using errcode = 'P0001', message = 'Advertiser not found.'; end if;
  if not public.user_has_perm(p_actor, v.society_id, 'manage_users') then
    raise exception using errcode = '42501', message = 'You do not have permission to do this.';
  end if;
  insert into profiles (id, full_name, must_change_password) values (p_user, public.check_person_name(p_name), true);
  insert into advertiser_logins (society_id, advertiser_id, user_id, created_by)
  values (v.society_id, v.id, p_user, p_actor) returning id into v_id;
  return v_id;
end $$;

create or replace function public._advertiser_for_admin_action(p_actor uuid, p_advertiser uuid, p_login uuid)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r record;
begin
  if p_login is not null then
    select l.society_id, l.user_id, l.advertiser_id into r from advertiser_logins l where l.id = p_login;
  else
    select v.society_id, null::uuid as user_id, v.id as advertiser_id into r from advertisers v where v.id = p_advertiser;
  end if;
  if r.society_id is null then raise exception using errcode = 'P0001', message = 'Advertiser not found.'; end if;
  if not public.user_has_perm(p_actor, r.society_id, 'manage_users') then
    raise exception using errcode = '42501', message = 'You do not have permission to do this.';
  end if;
  return jsonb_build_object('user_id', r.user_id, 'society_id', r.society_id, 'advertiser_id', r.advertiser_id,
                            'slug', (select slug from societies where id = r.society_id));
end $$;

create or replace function public.set_advertiser_login_status(p_login_id uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare l record;
begin
  select * into l from advertiser_logins where id = p_login_id;
  if not found then raise exception using errcode = 'P0001', message = 'Advertiser login not found.'; end if;
  perform public.assert_perm(l.society_id, 'manage_users');
  if p_status is null or p_status not in ('active', 'disabled') then
    raise exception using errcode = 'P0001', message = 'Invalid status.';
  end if;
  update advertiser_logins set status = p_status, disabled_at = case when p_status = 'disabled' then now() end
   where id = p_login_id;
end $$;

-- Is the signed-in user an advertiser? (Separate from my_context(), which stays untouched.)
create or replace function public.my_advertiser_context() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('login_id', l.id, 'advertiser_id', v.id, 'business_name', v.business_name,
                            'society_name', s.name)
    from advertiser_logins l join advertisers v on v.id = l.advertiser_id join societies s on s.id = l.society_id
   where l.user_id = auth.uid() and l.status = 'active'
$$;

-- Everything an advertiser may see: their own ads and anonymous view counts. No names, flats or money.
create or replace function public.advertiser_dashboard() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_adv uuid := public._my_advertiser(); v record;
begin
  if v_adv is null then
    raise exception using errcode = '42501', message = 'This login cannot view advertisements.';
  end if;
  select a.*, s.name as society_name into v from advertisers a join societies s on s.id = a.society_id where a.id = v_adv;
  return jsonb_build_object(
    'business_name', v.business_name, 'society_name', v.society_name,
    'total_flats', (select count(*) from units where society_id = v.society_id),
    'contact', public._ad_contact(v.society_id),
    'ads', (select coalesce(jsonb_agg(jsonb_build_object(
              'id', a.id, 'title', a.title, 'body', a.body, 'image_path', a.image_path,
              'business_name', v.business_name, 'category', v.category, 'phone', v.phone,
              'start_date', a.start_date, 'end_date', a.end_date,
              'daily_from', to_char(a.daily_from, 'HH24:MI'), 'daily_to', to_char(a.daily_to, 'HH24:MI'),
              'popup', a.popup, 'status', a.status, 'live', public._ad_live(a)
                          and coalesce((select enabled from ad_settings where society_id = a.society_id), true),
              'expired', a.end_date < public.ist_today(),
              'flats_seen', (select count(distinct x.unit_id) from ad_views x where x.ad_id = a.id),
              'days_seen', (select count(distinct x.viewed_on) from ad_views x where x.ad_id = a.id)
            ) order by a.created_at desc), '[]'::jsonb)
            from ads a where a.advertiser_id = v_adv and a.status in ('published', 'paused')));
end $$;

-- ---------------------------------------------------------------------------
-- Ad images: {society_id}/ads/{advertiser_id}/{file} in the existing private "attachments" bucket.
-- Added as separate policies so the existing can_read_object / can_write_object stay as they are.
-- ---------------------------------------------------------------------------
create or replace function public.can_read_ad_object(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select split_part(p_name, '/', 2) = 'ads'
     and (public.is_member(public.try_uuid(split_part(p_name, '/', 1)))
          or exists (select 1 from advertisers v
                      where v.id = public._my_advertiser()
                        and v.id = public.try_uuid(split_part(p_name, '/', 3))
                        and v.society_id = public.try_uuid(split_part(p_name, '/', 1))))
$$;

create or replace function public.can_write_ad_object(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select not public.is_view_only_session()
     and split_part(p_name, '/', 2) = 'ads'
     and split_part(p_name, '/', 4) <> ''
     and public.has_perm(public.try_uuid(split_part(p_name, '/', 1)), 'manage_settings')
     and exists (select 1 from advertisers v
                  where v.id = public.try_uuid(split_part(p_name, '/', 3))
                    and v.society_id = public.try_uuid(split_part(p_name, '/', 1)))
$$;

drop policy if exists hh_ads_read on storage.objects;
create policy hh_ads_read on storage.objects for select to authenticated
  using (bucket_id = 'attachments' and public.can_read_ad_object(name));
drop policy if exists hh_ads_insert on storage.objects;
create policy hh_ads_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'attachments' and public.can_write_ad_object(name));

-- ---------------------------------------------------------------------------
-- Function grants: close everything new, then open exactly what the app calls.
-- ---------------------------------------------------------------------------
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in (
       '_ad_live', '_my_advertiser', '_ad_contact', 'ad_board', 'ad_record_view', 'ad_popup_closed',
       'ad_admin_overview', 'ad_save_settings', 'ad_save_advertiser', 'ad_save', 'ad_set_status',
       'ad_show_popup_again', 'ad_settle_commission', '_create_advertiser_login', '_advertiser_for_admin_action',
       'set_advertiser_login_status', 'my_advertiser_context', 'advertiser_dashboard',
       'can_read_ad_object', 'can_write_ad_object')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
    if f.proname not like '\_%' then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;
