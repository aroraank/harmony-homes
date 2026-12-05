-- Harmony Homes — advertisement module tests (migration 20261204000001).
-- Run on a scratch/local database with all migrations and the seed loaded, never on production:
--   psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 -f supabase/tests/advertisements.test.sql
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = warning;

select id as soc from public.societies where slug = 'plot-colony' \gset
select id as u1 from public.units where society_id = :'soc' and code = 'P1-GF' \gset
select gen_random_uuid() as sa \gset
select gen_random_uuid() as r1 \gset
select gen_random_uuid() as av \gset
insert into auth.users (id, instance_id, aud, role, email) values
 (:'sa','00000000-0000-0000-0000-000000000000','authenticated','authenticated','ad-sa@plot-colony.local'),
 (:'r1','00000000-0000-0000-0000-000000000000','authenticated','authenticated','ad-r1@plot-colony.local'),
 (:'av','00000000-0000-0000-0000-000000000000','authenticated','authenticated','sharma@plot-colony.local');
insert into public.profiles (id, full_name, phone) values (:'sa','Ad Super','9876504000'), (:'r1','Ad Resident','9876504001');
insert into public.memberships (user_id, society_id, unit_id, role, status) values
 (:'sa', :'soc', null, 'super_admin', 'active'), (:'r1', :'soc', :'u1', 'resident', 'active');

\set as_sa 'reset role; select set_config(''request.jwt.claims'', json_build_object(''sub'', :''sa'', ''role'', ''authenticated'')::text, false); set role authenticated;'
\set as_r1 'reset role; select set_config(''request.jwt.claims'', json_build_object(''sub'', :''r1'', ''role'', ''authenticated'')::text, false); set role authenticated;'
\set as_av 'reset role; select set_config(''request.jwt.claims'', json_build_object(''sub'', :''av'', ''role'', ''authenticated'')::text, false); set role authenticated;'
\set as_view 'reset role; select set_config(''request.jwt.claims'', json_build_object(''sub'', :''r1'', ''role'', ''authenticated'', ''amr'', json_build_array(json_build_object(''method'',''otp'')))::text, false); set role authenticated;'
\set as_owner 'reset role; select set_config(''request.jwt.claims'', '''', false);'

create table public._ad (k text primary key, v text);
grant select, insert on public._ad to authenticated;
insert into public._ad values ('soc', :'soc'), ('u1', :'u1'), ('av', :'av'), ('sa', :'sa');
create or replace function public._g(p text) returns uuid language sql stable as $$ select v::uuid from public._ad where k = p $$;
create or replace function public._chk(p_ok boolean, p_msg text) returns void language plpgsql as $$
begin if not coalesce(p_ok, false) then raise exception using errcode = 'TF001', message = 'TEST FAIL: ' || p_msg; end if; end $$;
-- the statement must be refused (any error other than our own test failure)
create or replace function public._refused(p_sql text, p_msg text) returns void language plpgsql as $$
begin
  begin execute p_sql; exception when others then return; end;
  raise exception using errcode = 'TF001', message = 'TEST FAIL (was allowed): ' || p_msg;
end $$;
grant execute on function public._g(text), public._chk(boolean, text), public._refused(text, text) to authenticated;

\echo 1. Empty board shows the super admin as contact
:as_r1
select public._chk(jsonb_array_length(public.ad_board(public._g('soc')) -> 'ads') = 0, 'no ads yet');
select public._chk((public.ad_board(public._g('soc')) #>> '{contact,phone}') is not null, 'default contact');
select public._chk((public.ad_board(public._g('soc')) ->> 'commission_percent')::int = 20, 'default commission');

\echo 2. Residents cannot manage ads or read the tables
select public._refused($q$select public.ad_admin_overview(public._g('soc'))$q$, 'resident overview');
select public._refused($q$select public.ad_save_advertiser(public._g('soc'), null, 'X Shop', 'grocery', null, null)$q$, 'resident save');
select public._refused($q$select * from public.ads$q$, 'resident reads ads table');
select public._refused($q$select * from public.advertisers$q$, 'resident reads advertisers table');

\echo 3. Admin creates, publishes
:as_sa
insert into public._ad select 'adv', public.ad_save_advertiser(public._g('soc'), null, 'Sharma Ration', 'grocery', 'Mr Sharma', '9876511111')::text;
insert into public._ad select 'adv2', public.ad_save_advertiser(public._g('soc'), null, 'City Plumber', 'plumber', null, null)::text;
select public._refused($q$select public.ad_save_advertiser(public._g('soc'), null, 'Bad', 'liquor', null, null)$q$, 'unknown category');
insert into public._ad select 'ad', public.ad_save(public._g('soc'), null, jsonb_build_object(
  'advertiser_id', public._g('adv'), 'title', 'Fresh ration at home', 'start_date', public.ist_today(),
  'end_date', public.ist_today() + 30, 'fee_paise', 100000, 'referrer_unit_id', public._g('u1')))::text;
select public._refused(format($q$select public.ad_save(public._g('soc'), null, jsonb_build_object('advertiser_id', public._g('adv'),
  'title', 'Wrong path', 'start_date', public.ist_today(), 'end_date', public.ist_today(),
  'image_path', %L))$q$, public._g('soc')::text || '/ads/' || public._g('adv2')::text || '/a.jpg'), 'image of another advertiser');
select public._refused($q$select public.ad_save(public._g('soc'), null, jsonb_build_object('advertiser_id', public._g('adv'),
  'title', 'Bad dates', 'start_date', public.ist_today(), 'end_date', public.ist_today() - 1))$q$, 'end before start');
select public._chk((public.ad_admin_overview(public._g('soc')) #>> '{ads,0,commission_paise}')::bigint = 20000, '20% of 1000 rupees');
:as_r1
select public._chk(jsonb_array_length(public.ad_board(public._g('soc')) -> 'ads') = 0, 'draft is hidden');
:as_sa
select public.ad_set_status(public._g('ad'), 'published');

\echo 4. Member sees it, pop-up once, view counted once a day
:as_r1
select public._chk((public.ad_board(public._g('soc')) #>> '{ads,0,popup_pending}')::boolean, 'popup pending');
select public._chk(not (public.ad_board(public._g('soc')) #> '{ads,0}') ? 'fee_paise', 'no fee for members');
select public.ad_record_view(public._g('ad'));
select public.ad_record_view(public._g('ad'));
select public.ad_popup_closed(public._g('ad'));
select public._chk(not (public.ad_board(public._g('soc')) #>> '{ads,0,popup_pending}')::boolean, 'popup done');
:as_sa
select public.ad_show_popup_again(public._g('ad'));
:as_r1
select public._chk((public.ad_board(public._g('soc')) #>> '{ads,0,popup_pending}')::boolean, 'popup again');
:as_owner
select public._chk((select count(*) from public.ad_views) = 1, 'one view row per day');

\echo 5. View-as sessions cannot write
:as_view
select public._chk(jsonb_array_length(public.ad_board(public._g('soc')) -> 'ads') = 1, 'view-as can look');
select public._refused($q$select public.ad_popup_closed(public._g('ad'))$q$, 'view-as write');

\echo 6. Time window, pause, expiry, switch off
:as_sa
select public.ad_save(public._g('soc'), public._g('ad'), jsonb_build_object('advertiser_id', public._g('adv'), 'title', 'Fresh ration at home',
  'start_date', public.ist_today(), 'end_date', public.ist_today() + 30, 'fee_paise', 100000, 'referrer_unit_id', public._g('u1'),
  'daily_from', to_char((now() at time zone 'Asia/Kolkata') + interval '2 hours', 'HH24:MI'),
  'daily_to', to_char((now() at time zone 'Asia/Kolkata') + interval '3 hours', 'HH24:MI')));
:as_r1
select public._chk(jsonb_array_length(public.ad_board(public._g('soc')) -> 'ads') = 0, 'outside daily window');
:as_sa
select public.ad_save(public._g('soc'), public._g('ad'), jsonb_build_object('advertiser_id', public._g('adv'), 'title', 'Fresh ration at home',
  'start_date', public.ist_today(), 'end_date', public.ist_today() + 30, 'fee_paise', 100000, 'referrer_unit_id', public._g('u1'),
  'daily_from', to_char((now() at time zone 'Asia/Kolkata') - interval '1 hour', 'HH24:MI'),
  'daily_to', to_char((now() at time zone 'Asia/Kolkata') + interval '1 hour', 'HH24:MI')));
:as_r1
select public._chk(jsonb_array_length(public.ad_board(public._g('soc')) -> 'ads') = 1, 'inside daily window');
:as_sa
select public.ad_set_status(public._g('ad'), 'paused');
:as_r1
select public._chk(jsonb_array_length(public.ad_board(public._g('soc')) -> 'ads') = 0, 'paused hidden');
:as_sa
select public.ad_set_status(public._g('ad'), 'published');
select public.ad_save_settings(public._g('soc'), false, null, null, 20, 6);
:as_r1
select public._chk(not (public.ad_board(public._g('soc')) ->> 'enabled')::boolean, 'switched off');
:as_sa
select public.ad_save_settings(public._g('soc'), true, 'Committee', '9876522222', 25, 8);
select public._chk((public.ad_admin_overview(public._g('soc')) #>> '{ads,0,commission_percent}')::int = 20, 'percent frozen');

\echo 6b. Fee is booked once through the existing ledger function
select public._chk(not (public.ad_admin_overview(public._g('soc')) #>> '{ads,0,fee_recorded}')::boolean, 'fee not booked yet');
select public.record_adjustment(public.general_fund_id(public._g('soc')), 'credit', 'adjustment', 100000, public.ist_today(),
  'Advertisement fee: Sharma Ration', 'ad-fee-' || public._g('ad')::text);
select public.record_adjustment(public.general_fund_id(public._g('soc')), 'credit', 'adjustment', 100000, public.ist_today(),
  'Advertisement fee: Sharma Ration', 'ad-fee-' || public._g('ad')::text);
select public._chk((public.ad_admin_overview(public._g('soc')) #>> '{ads,0,fee_recorded}')::boolean, 'fee booked');
:as_owner
select public._chk((select count(*) from public.ledger_entries where idempotency_key = 'ad-fee-' || public._g('ad')::text) = 1, 'booked once');
:as_sa

\echo 7. Commission settles once, then locks
select public.ad_settle_commission(public._g('ad'));
select public._refused($q$select public.ad_settle_commission(public._g('ad'))$q$, 'double settle');
select public._refused($q$select public.ad_save(public._g('soc'), public._g('ad'), jsonb_build_object('advertiser_id', public._g('adv'),
  'title', 'Fresh ration at home', 'start_date', public.ist_today(), 'end_date', public.ist_today() + 30, 'fee_paise', 500000,
  'referrer_unit_id', public._g('u1')))$q$, 'fee change after settle');

\echo 8. Storage rules for ad images
select public._chk(public.can_write_ad_object(public._g('soc')::text || '/ads/' || public._g('adv')::text || '/a.jpg'), 'admin uploads');
select public._chk(not public.can_write_ad_object(public._g('soc')::text || '/ledger/' || public._g('adv')::text || '/a.jpg'), 'only ads folder');
:as_r1
select public._chk(public.can_read_ad_object(public._g('soc')::text || '/ads/' || public._g('adv')::text || '/a.jpg'), 'member reads');
select public._chk(not public.can_write_ad_object(public._g('soc')::text || '/ads/' || public._g('adv')::text || '/a.jpg'), 'member cannot upload');
select public._refused($q$select public._create_advertiser_login(public._g('sa'), public._g('av'), public._g('adv'), 'Hacker')$q$, 'internal function');

\echo 9. Advertiser login sees only its own ads
:as_owner
select public._create_advertiser_login(:'sa', :'av', public._g('adv'), 'Mr Sharma');
:as_av
select public._refused($q$select public.advertiser_dashboard()$q$, 'before PIN change');
:as_owner
update public.profiles set must_change_password = false where id = :'av';
:as_av
select public._chk(jsonb_array_length(public.advertiser_dashboard() -> 'ads') = 1, 'own ad');
select public._chk((public.advertiser_dashboard() #>> '{ads,0,flats_seen}')::int = 1, 'flat count');
select public._chk(not (public.advertiser_dashboard() #> '{ads,0}') ? 'fee_paise', 'no money for advertiser');
select public._chk(public.my_context() -> 'memberships' = '[]'::jsonb, 'not a member');
select public._chk(public.can_read_ad_object(public._g('soc')::text || '/ads/' || public._g('adv')::text || '/a.jpg'), 'own image');
select public._chk(not public.can_read_ad_object(public._g('soc')::text || '/ads/' || public._g('adv2')::text || '/a.jpg'), 'not others image');
select public._chk(not public.can_read_object(public._g('soc')::text || '/ledger/x/a.jpg'), 'no society files');
select public._chk((select count(*) from public.units) = 0, 'no flats');
select public._chk((select count(*) from public.memberships) = 0, 'no members');
select public._chk((select count(*) from public.ledger_entries) = 0, 'no ledger');
select public._chk((select count(*) from public.profiles) = 1, 'only own profile');
select public._refused($q$select public.ad_board(public._g('soc'))$q$, 'advertiser board');
select public._refused($q$select public.dashboard(public._g('soc'))$q$, 'advertiser dashboard of society');
select public._refused($q$select public.contact_directory(public._g('soc'))$q$, 'advertiser contacts');
select public._refused($q$select public.ad_admin_overview(public._g('soc'))$q$, 'advertiser admin');
:as_sa
select public.set_advertiser_login_status((public.ad_admin_overview(public._g('soc')) #>> '{advertisers,1,logins,0,id}')::uuid, 'disabled');
:as_av
select public._refused($q$select public.advertiser_dashboard()$q$, 'disabled login');
select public._chk(public.my_advertiser_context() is null, 'disabled context');

\echo 9b. Advertiser address
:as_sa
select public.ad_save_advertiser(public._g('soc'), public._g('adv'), 'Sharma Ration', 'grocery', 'Mr Sharma', '9876511111', 'Shop 4, Main Market, Zirakpur');
select public.ad_save_advertiser(public._g('soc'), public._g('adv'), 'Sharma Ration', 'grocery', 'Mr Sharma', '9876511111');
select public._chk(public.ad_admin_overview(public._g('soc'))::text like '%Shop 4, Main Market, Zirakpur%', 'address saved and kept');
select public._refused($q$select public.ad_save_advertiser(public._g('soc'), public._g('adv'), 'Sharma Ration', 'grocery', null, null, 'abc')$q$, 'short address');

\echo 10. Audit chain still verifies
:as_sa
select public._chk((public.verify_audit_chain(public._g('soc')) ->> 'ok')::boolean, 'audit chain');

:as_owner
drop table public._ad cascade;
drop function public._g(text), public._chk(boolean, text), public._refused(text, text);
\echo ALL advertisement checks passed
