-- Advertiser full address, shown with the phone number on the Home banner and pop-up.
-- Needs 20261204000001_advertisements.sql first. Additive and safe to run again.
-- (If you ever re-run that earlier file, run this one again after it.)

alter table public.advertisers add column if not exists address text
  check (address is null or char_length(address) <= 200);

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
           'business_name', v.business_name, 'category', v.category, 'phone', v.phone, 'address', v.address, 'weight', a.weight,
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

create or replace function public.ad_admin_overview(p_society uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s record; v_advertisers jsonb; v_ads jsonb;
begin
  perform public.assert_perm(p_society, 'manage_settings');
  select * into s from ad_settings where society_id = p_society;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', v.id, 'business_name', v.business_name, 'category', v.category,
           'contact_name', v.contact_name, 'phone', v.phone, 'address', v.address,
           'logins', (select coalesce(jsonb_agg(jsonb_build_object(
                        'id', l.id, 'status', l.status, 'full_name', p.full_name,
                        'must_change_password', p.must_change_password) order by l.created_at), '[]'::jsonb)
                        from advertiser_logins l join profiles p on p.id = l.user_id where l.advertiser_id = v.id)
         ) order by lower(v.business_name)), '[]'::jsonb)
    into v_advertisers from advertisers v where v.society_id = p_society;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', a.id, 'advertiser_id', a.advertiser_id, 'business_name', v.business_name, 'category', v.category,
           'phone', v.phone, 'address', v.address, 'title', a.title, 'body', a.body, 'image_path', a.image_path,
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

drop function if exists public.ad_save_advertiser(uuid, uuid, text, text, text, text);
create or replace function public.ad_save_advertiser(
  p_society uuid, p_id uuid, p_business_name text, p_category text, p_contact_name text, p_phone text,
  p_address text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_name text := public.clean_text(p_business_name); v_addr text := public.clean_text(p_address);
begin
  perform public.assert_perm(p_society, 'manage_settings');
  if char_length(coalesce(v_name, '')) not between 2 and 60 then
    raise exception using errcode = 'P0001', message = 'Enter the business name (2 to 60 letters).';
  end if;
  if p_category is null or p_category not in
     ('grocery', 'daily_use', 'electrician', 'plumber', 'carpenter', 'builder', 'bank', 'credit_card', 'other') then
    raise exception using errcode = 'P0001', message = 'Choose a category.';
  end if;
  -- not sent (null) keeps the saved address
  if v_addr is not null and char_length(v_addr) not between 5 and 200 then
    raise exception using errcode = 'P0001', message = 'Enter the full address (5 to 200 letters).';
  end if;
  if p_id is null then
    insert into advertisers (society_id, business_name, category, contact_name, phone, address, created_by)
    values (p_society, v_name, p_category, left(public.clean_text(p_contact_name), 60),
            public.norm_phone(p_phone), v_addr, auth.uid())
    returning id into v_id;
  else
    update advertisers set business_name = v_name, category = p_category,
           contact_name = left(public.clean_text(p_contact_name), 60), phone = public.norm_phone(p_phone),
           address = coalesce(v_addr, address),
           updated_at = now()
     where id = p_id and society_id = p_society
    returning id into v_id;
    if v_id is null then raise exception using errcode = 'P0001', message = 'Advertiser not found.'; end if;
  end if;
  return v_id;
end $$;

revoke execute on function public.ad_save_advertiser(uuid, uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.ad_save_advertiser(uuid, uuid, text, text, text, text, text) to authenticated, service_role;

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
              'business_name', v.business_name, 'category', v.category, 'phone', v.phone, 'address', v.address,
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

notify pgrst, 'reload schema';
