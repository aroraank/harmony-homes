import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Copy, KeyRound, Megaphone, Pause, Pencil, Play, Plus, Power, RotateCcw, Trash2, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { addDays, formatDate, formatINR, istToday, MOBILE_RE, normalizeMobile, parseRupeesToPaise } from '@harmony/shared';
import { useMember } from '@/lib/auth';
import { errorMessage, invokeFn, rpc, supabase } from '@/lib/supabase';
import { invalidateMoney, unwrap, useUnits } from '@/lib/queries';
import { AD_CATEGORIES, AD_IMAGE, uploadAdImage, type AdContact } from '@/lib/ads';
import { AdCard } from '@/components/ads/AdCard';
import { AmountInput } from '@/components/AmountInput';
import { ConfirmSheet } from '@/components/ConfirmSheet';
import { Field } from '@/components/Field';
import { IntInput } from '@/components/IntInput';
import { PageHeader, SectionTitle } from '@/components/PageHeader';
import { PhoneInput } from '@/components/PhoneInput';
import { EmptyState, QueryState } from '@/components/States';
import { UnitSelect } from '@/components/UnitSelect';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';

interface Login {
  id: string;
  status: 'active' | 'disabled';
  full_name: string;
  must_change_password: boolean;
}
interface Advertiser {
  id: string;
  business_name: string;
  category: string;
  contact_name: string | null;
  phone: string | null;
  address?: string | null;
  logins: Login[];
}
interface AdminAd {
  id: string;
  advertiser_id: string;
  business_name: string;
  category: string;
  phone: string | null;
  address?: string | null;
  title: string;
  body: string | null;
  image_path: string | null;
  start_date: string;
  end_date: string;
  daily_from: string | null;
  daily_to: string | null;
  weight: number;
  popup: boolean;
  status: 'draft' | 'published' | 'paused';
  live: boolean;
  expired: boolean;
  fee_paise: number | null;
  referrer_unit_id: string | null;
  referrer_unit_code: string | null;
  commission_percent: number | null;
  commission_choice: 'adjust' | 'society' | null;
  commission_paise: number;
  commission_settled_at: string | null;
  fee_recorded: boolean;
  flats_seen: number;
  people_seen: number;
}
interface Settings {
  enabled: boolean;
  contact_name: string | null;
  contact_phone: string | null;
  commission_percent: number;
  rotate_seconds: number;
}
interface Overview {
  settings: Settings;
  default_contact: AdContact;
  advertisers: Advertiser[];
  ads: AdminAd[];
}
type Slip = { username: string; password: string };
type Confirm = { title: string; description: string; label: string; destructive?: boolean; run: () => Promise<void> };

export default function AdsPage() {
  const { t } = useTranslation();
  const m = useMember();
  const qc = useQueryClient();
  const allowed = m.can('manage_settings');
  const q = useQuery({
    queryKey: ['adAdmin', m.societyId],
    enabled: allowed,
    queryFn: () => rpc<Overview>('ad_admin_overview', { p_society: m.societyId }),
  });
  const [adForm, setAdForm] = useState<{ ad: AdminAd | null } | null>(null);
  const [advForm, setAdvForm] = useState<{ adv: Advertiser | null } | null>(null);
  const [loginFor, setLoginFor] = useState<Advertiser | null>(null);
  const [slip, setSlip] = useState<Slip | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [busy, setBusy] = useState(false);

  if (!allowed) return <EmptyState title={t('You do not have permission to do this.')} />;

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['adAdmin'] });
    void qc.invalidateQueries({ queryKey: ['adBoard'] });
  };
  const act = async (fn: () => Promise<unknown>, done = t('Saved')) => {
    setBusy(true);
    try {
      await fn();
      toast.success(done);
      setConfirm(null);
      refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const setStatus = (ad: AdminAd, status: string) => act(() => rpc('ad_set_status', { p_ad_id: ad.id, p_status: status }));

  const recordFee = (ad: AdminAd) =>
    setConfirm({
      title: t('Record fee in society fund?'),
      description: t('{{a}} from {{n}} will be added to the General fund as received today.', {
        a: formatINR(ad.fee_paise),
        n: ad.business_name,
      }),
      label: t('Record fee'),
      run: () =>
        act(async () => {
          const funds = unwrap<{ id: string }[]>(
            await supabase.from('funds').select('id').eq('society_id', m.societyId).eq('kind', 'general'),
          );
          await rpc('record_adjustment', {
            p_fund_id: funds[0]?.id,
            p_direction: 'credit',
            p_category: 'adjustment',
            p_amount_paise: ad.fee_paise,
            p_entry_date: istToday(),
            p_note: `Advertisement fee: ${ad.business_name} — ${ad.title}`,
            // one key per ad, so the fee can never be booked twice
            p_idempotency_key: `ad-fee-${ad.id}`,
          });
          invalidateMoney(qc);
        }),
    });

  return (
    <div className="animate-fade-up">
      <PageHeader
        title={t('Advertisements')}
        subtitle={t('Local businesses shown on the Home page.')}
        back
        actions={
          <Button size="sm" disabled={!q.data?.advertisers.length} onClick={() => setAdForm({ ad: null })}>
            <Plus /> {t('New ad')}
          </Button>
        }
      />

      <Alert>
        {t(
          'Accept only everyday needs: ration and daily-use shops, electricians, plumbers, carpenters, builders, banks and credit cards. Check every ad before publishing.',
        )}
      </Alert>

      <QueryState query={q}>
        {(d) => (
          <>
            <SectionTitle>{t('Ads')}</SectionTitle>
            {d.ads.length === 0 && (
              <EmptyState
                icon={<Megaphone className="size-7" />}
                title={t('No advertisement yet')}
                hint={d.advertisers.length ? t('Create the first one with "New ad".') : t('First add an advertiser below.')}
              />
            )}
            <div className="space-y-3">
              {d.ads.map((a) => (
                <Card key={a.id} className="space-y-2.5 p-3.5">
                  <AdCard ad={a} />
                  <div className="flex flex-wrap items-center gap-1.5">
                    {a.expired ? (
                      <Badge variant="muted">{t('Finished')}</Badge>
                    ) : a.status === 'draft' ? (
                      <Badge variant="muted">{t('Draft')}</Badge>
                    ) : a.status === 'paused' ? (
                      <Badge variant="warning">{t('Paused')}</Badge>
                    ) : a.live ? (
                      <Badge variant="success">{t('Showing now')}</Badge>
                    ) : (
                      <Badge variant="muted">{t('Scheduled')}</Badge>
                    )}
                    <span className="text-[12.5px] text-muted-foreground">
                      {formatDate(a.start_date)} – {formatDate(a.end_date)}
                      {a.daily_from ? ` · ${a.daily_from}–${a.daily_to}` : ''}
                      {a.weight > 1 ? ` · ${a.weight}x` : ''}
                    </span>
                  </div>
                  <p className="text-[13px]">
                    {t('Seen by {{f}} flats ({{p}} people)', { f: a.flats_seen, p: a.people_seen })}
                  </p>

                  {!!a.fee_paise && (
                    <div className="space-y-1.5 rounded-xl border bg-muted/30 p-2.5 text-[12.5px]">
                      <p className="font-bold">
                        {t('Fee')}: {formatINR(a.fee_paise)} · {a.fee_recorded ? t('recorded in fund') : t('not recorded yet')}
                      </p>
                      {!a.fee_recorded && m.can('record_adjustment') && (
                        <Button size="sm" variant="outline" onClick={() => recordFee(a)}>
                          {t('Record fee')}
                        </Button>
                      )}
                      {a.referrer_unit_id && (
                        <>
                          <p>
                            {t('Referral by {{u}}: {{p}}% = {{a}}', {
                              u: a.referrer_unit_code,
                              p: a.commission_percent,
                              a: formatINR(a.commission_paise),
                            })}{' '}
                            · {a.commission_choice === 'society' ? t('left with the society') : t('adjust in monthly payment')}
                          </p>
                          {a.commission_settled_at ? (
                            <Badge variant="success">{t('Commission settled')}</Badge>
                          ) : (
                            <>
                              {a.commission_choice === 'adjust' && (
                                <p className="text-muted-foreground">
                                  {t(
                                    'To adjust it: 1) record an expense of this amount (category Other, "Referral commission"), 2) record a payment of the same amount for that flat (mode Other), 3) tap "Mark settled".',
                                  )}
                                </p>
                              )}
                              <div className="flex flex-wrap gap-1.5">
                                {a.commission_choice === 'adjust' && (
                                  <>
                                    <Button size="sm" variant="outline" asChild>
                                      <Link to="/admin/expense">{t('Record expense')}</Link>
                                    </Button>
                                    <Button size="sm" variant="outline" asChild>
                                      <Link to="/admin/payment">{t('Record payment')}</Link>
                                    </Button>
                                  </>
                                )}
                                <Button
                                  size="sm"
                                  onClick={() =>
                                    setConfirm({
                                      title: t('Mark commission as settled?'),
                                      description: t('This only notes that it is done. It does not move any money.'),
                                      label: t('Mark settled'),
                                      run: () => act(() => rpc('ad_settle_commission', { p_ad_id: a.id })),
                                    })
                                  }
                                >
                                  {t('Mark settled')}
                                </Button>
                              </div>
                            </>
                          )}
                        </>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-1.5">
                    {a.status === 'published' && !a.expired ? (
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => void setStatus(a, 'paused')}>
                        <Pause /> {t('Pause')}
                      </Button>
                    ) : (
                      !a.expired && (
                        <Button
                          size="sm"
                          onClick={() =>
                            setConfirm({
                              title: t('Publish this ad?'),
                              description: a.popup
                                ? t('Members will see it on Home, and once as a pop-up.')
                                : t('Members will see it on Home.'),
                              label: t('Publish'),
                              run: () => setStatus(a, 'published'),
                            })
                          }
                        >
                          <Play /> {t('Publish')}
                        </Button>
                      )
                    )}
                    <Button size="sm" variant="outline" onClick={() => setAdForm({ ad: a })}>
                      <Pencil /> {t('Edit')}
                    </Button>
                    {a.status === 'published' && !a.expired && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setConfirm({
                            title: t('Show the pop-up again?'),
                            description: t('Every member will get this pop-up once more.'),
                            label: t('Show again'),
                            run: () => act(() => rpc('ad_show_popup_again', { p_ad_id: a.id })),
                          })
                        }
                      >
                        <RotateCcw /> {t('Pop-up again')}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setConfirm({
                          title: t('Remove this ad?'),
                          description: t('It will disappear for everyone, including the advertiser.'),
                          label: t('Remove'),
                          destructive: true,
                          run: () => setStatus(a, 'removed'),
                        })
                      }
                    >
                      <Trash2 /> {t('Remove')}
                    </Button>
                  </div>
                </Card>
              ))}
            </div>

            <SectionTitle
              action={
                <Button size="sm" variant="outline" onClick={() => setAdvForm({ adv: null })}>
                  <Plus /> {t('Add advertiser')}
                </Button>
              }
            >
              {t('Advertisers')}
            </SectionTitle>
            <div className="space-y-2">
              {d.advertisers.map((v) => (
                <Card key={v.id} className="space-y-2 p-3.5">
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="break-words font-bold">{v.business_name}</p>
                      <p className="break-words text-[12.5px] text-muted-foreground">
                        {[t(AD_CATEGORIES[v.category] ?? 'Other'), v.contact_name, v.phone].filter(Boolean).join(' · ')}
                      </p>
                      {v.address && <p className="break-words text-[12.5px] text-muted-foreground">{v.address}</p>}
                    </div>
                    <Button variant="ghost" size="icon-sm" aria-label={t('Edit')} onClick={() => setAdvForm({ adv: v })}>
                      <Pencil />
                    </Button>
                  </div>
                  {v.logins.map((l) => (
                    <div key={l.id} className="flex items-center gap-2 rounded-xl border px-2.5 py-1.5 text-[12.5px]">
                      <span className="min-w-0 flex-1 break-words">
                        {l.full_name} ·{' '}
                        {l.status === 'disabled' ? t('Disabled') : l.must_change_password ? t('PIN not changed yet') : t('Active')}
                      </span>
                      {m.can('manage_users') && (
                        <>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={t('Reset PIN')}
                            onClick={() =>
                              setConfirm({
                                title: t('Give a new PIN?'),
                                description: t('{{name}} will be signed out and must set a new PIN at the next sign-in.', {
                                  name: l.full_name,
                                }),
                                label: t('Create new PIN'),
                                run: async () => {
                                  setBusy(true);
                                  try {
                                    setSlip(await invokeFn<Slip>('admin-users', { action: 'reset_advertiser_password', login_id: l.id }));
                                    setConfirm(null);
                                    refresh();
                                  } catch (e) {
                                    toast.error(errorMessage(e));
                                  } finally {
                                    setBusy(false);
                                  }
                                },
                              })
                            }
                          >
                            <KeyRound />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={l.status === 'active' ? t('Disable') : t('Enable')}
                            onClick={() =>
                              void act(() =>
                                rpc('set_advertiser_login_status', {
                                  p_login_id: l.id,
                                  p_status: l.status === 'active' ? 'disabled' : 'active',
                                }),
                              )
                            }
                          >
                            <Power className={l.status === 'active' ? 'text-destructive' : ''} />
                          </Button>
                        </>
                      )}
                    </div>
                  ))}
                  {m.can('manage_users') && (
                    <Button size="sm" variant="outline" onClick={() => setLoginFor(v)}>
                      <UserPlus /> {t('Create view login')}
                    </Button>
                  )}
                </Card>
              ))}
            </div>

            <SectionTitle>{t('Ad box settings')}</SectionTitle>
            <SettingsCard settings={d.settings} fallback={d.default_contact} onSaved={refresh} />

            {adForm && (
              <AdForm
                ad={adForm.ad}
                advertisers={d.advertisers}
                onClose={() => setAdForm(null)}
                onSaved={() => {
                  setAdForm(null);
                  refresh();
                }}
              />
            )}
          </>
        )}
      </QueryState>

      {advForm && (
        <AdvertiserForm
          adv={advForm.adv}
          onClose={() => setAdvForm(null)}
          onSaved={() => {
            setAdvForm(null);
            refresh();
          }}
        />
      )}
      {loginFor && (
        <LoginForm
          adv={loginFor}
          onClose={() => setLoginFor(null)}
          onCreated={(s) => {
            setLoginFor(null);
            setSlip(s);
            refresh();
          }}
        />
      )}

      <ConfirmSheet
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm?.title ?? ''}
        description={confirm?.description}
        confirmLabel={confirm?.label ?? ''}
        destructive={confirm?.destructive}
        loading={busy}
        onConfirm={() => void confirm?.run()}
      />

      <Dialog open={!!slip} onOpenChange={(o) => !o && setSlip(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('Advertiser login')}</DialogTitle>
          </DialogHeader>
          <Alert>{t('Write this down now — the PIN is shown only once.')}</Alert>
          <Card className="mt-3 space-y-2 p-4">
            <p className="text-[13px] text-muted-foreground">{t('Username')}</p>
            <p className="tabular text-[22px] font-extrabold tracking-wide">{slip?.username}</p>
            <p className="text-[13px] text-muted-foreground">{t('Temporary PIN')}</p>
            <p className="tabular text-[22px] font-extrabold tracking-[0.3em]">{slip?.password}</p>
          </Card>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                void navigator.clipboard
                  ?.writeText(`${window.location.origin}\n${t('Username')}: ${slip?.username}\n${t('Temporary PIN')}: ${slip?.password}`)
                  .then(() => toast.success(t('Copied')))
                  .catch(() => toast.error(t('Could not copy')));
              }}
            >
              <Copy /> {t('Copy')}
            </Button>
            <Button onClick={() => setSlip(null)}>{t('Done')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SettingsCard({ settings, fallback, onSaved }: { settings: Settings; fallback: AdContact; onSaved: () => void }) {
  const { t } = useTranslation();
  const m = useMember();
  const [enabled, setEnabled] = useState(settings.enabled);
  const [name, setName] = useState(settings.contact_name ?? '');
  const [phone, setPhone] = useState(settings.contact_phone ?? '');
  const [pct, setPct] = useState(String(settings.commission_percent));
  const [secs, setSecs] = useState(String(settings.rotate_seconds));
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const p = phone.trim() ? normalizeMobile(phone) : null;
    if (p && !MOBILE_RE.test(p)) return toast.error(t('Enter a valid 10-digit Indian mobile number'));
    setBusy(true);
    try {
      await rpc('ad_save_settings', {
        p_society: m.societyId,
        p_enabled: enabled,
        p_contact_name: name,
        p_contact_phone: p,
        p_commission_percent: Number(pct),
        p_rotate_seconds: Number(secs),
      });
      toast.success(t('Saved'));
      onSaved();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="space-y-3 p-4">
      <label className="flex items-center justify-between gap-3 text-[14px] font-semibold">
        {t('Show the ad box on Home')}
        <Switch checked={enabled} onCheckedChange={setEnabled} />
      </label>
      <Field label={t('Contact name')} hint={fallback.name ? t('Empty = {{v}}', { v: fallback.name }) : undefined}>
        <Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label={t('Contact mobile')} hint={fallback.phone ? t('Empty = {{v}}', { v: fallback.phone }) : undefined}>
        <PhoneInput value={phone} onChange={(e) => setPhone(e.target.value)} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('Commission %')}>
          <IntInput max={50} value={pct} onChange={(e) => setPct(e.target.value)} />
        </Field>
        <Field label={t('Seconds per ad')}>
          <IntInput max={60} value={secs} onChange={(e) => setSecs(e.target.value)} />
        </Field>
      </div>
      <Button onClick={() => void save()} loading={busy}>
        {t('Save')}
      </Button>
    </Card>
  );
}

function AdvertiserForm({ adv, onClose, onSaved }: { adv: Advertiser | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const m = useMember();
  const [business, setBusiness] = useState(adv?.business_name ?? '');
  const [category, setCategory] = useState(adv?.category ?? '');
  const [contact, setContact] = useState(adv?.contact_name ?? '');
  const [phone, setPhone] = useState(adv?.phone ?? '');
  const [address, setAddress] = useState(adv?.address ?? '');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const p = phone.trim() ? normalizeMobile(phone) : null;
    if (p && !MOBILE_RE.test(p)) return toast.error(t('Enter a valid 10-digit Indian mobile number'));
    setBusy(true);
    try {
      await rpc('ad_save_advertiser', {
        p_society: m.societyId,
        p_id: adv?.id ?? null,
        p_business_name: business,
        p_category: category,
        p_contact_name: contact,
        p_phone: p,
        p_address: address.trim(),
      });
      toast.success(t('Saved'));
      onSaved();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{adv ? t('Edit advertiser') : t('Add advertiser')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <Field label={t('Business name')}>
            <Input value={business} maxLength={60} onChange={(e) => setBusiness(e.target.value)} />
          </Field>
          <Field label={t('Category')}>
            <NativeSelect value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">{t('Choose…')}</option>
              {Object.entries(AD_CATEGORIES).map(([k, v]) => (
                <option key={k} value={k}>
                  {t(v)}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label={t('Contact person')} optional>
            <Input value={contact} maxLength={60} onChange={(e) => setContact(e.target.value)} />
          </Field>
          <Field label={t('Mobile shown to members')} optional>
            <PhoneInput value={phone} onChange={(e) => setPhone(e.target.value)} />
          </Field>
          <Field label={t('Full address')} hint={t('Shown to members under the advertisement.')}>
            <Textarea value={address} maxLength={200} rows={3} onChange={(e) => setAddress(e.target.value)} />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button onClick={() => void save()} loading={busy} disabled={business.trim().length < 2 || !category || address.trim().length < 5}>
            {t('Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function LoginForm({ adv, onClose, onCreated }: { adv: Advertiser; onClose: () => void; onCreated: (s: Slip) => void }) {
  const { t } = useTranslation();
  const [username, setUsername] = useState('ad-');
  const [name, setName] = useState(adv.contact_name ?? '');
  const [busy, setBusy] = useState(false);
  const valid = /^[a-zA-Z][a-zA-Z0-9-]{3,39}$/.test(username) && name.trim().length >= 2;

  const go = async () => {
    setBusy(true);
    try {
      onCreated(
        await invokeFn<Slip>('admin-users', {
          action: 'create_advertiser_login',
          advertiser_id: adv.id,
          username,
          full_name: name.trim(),
        }),
      );
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('Create view login')}</DialogTitle>
        </DialogHeader>
        <Alert>{t('They will see only their own ads and how many flats saw them. No society data.')}</Alert>
        <div className="mt-3 space-y-3">
          <Field label={t('Username')} hint={t('Letters, digits, dashes — e.g. ad-sharma')}>
            <Input
              value={username}
              maxLength={40}
              autoCapitalize="none"
              onChange={(e) => setUsername(e.target.value.replace(/[^a-zA-Z0-9-]/g, ''))}
            />
          </Field>
          <Field label={t('Person name')}>
            <Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button onClick={() => void go()} loading={busy} disabled={!valid}>
            {t('Create login')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AdForm({
  ad,
  advertisers,
  onClose,
  onSaved,
}: {
  ad: AdminAd | null;
  advertisers: Advertiser[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const m = useMember();
  const units = useUnits(m.societyId);
  const [advId, setAdvId] = useState(ad?.advertiser_id ?? (advertisers.length === 1 ? advertisers[0].id : ''));
  const [title, setTitle] = useState(ad?.title ?? '');
  const [body, setBody] = useState(ad?.body ?? '');
  const [imagePath, setImagePath] = useState(ad?.image_path ?? null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [start, setStart] = useState(ad?.start_date ?? istToday());
  const [end, setEnd] = useState(ad?.end_date ?? addDays(istToday(), 29));
  const [from, setFrom] = useState(ad?.daily_from ?? '');
  const [to, setTo] = useState(ad?.daily_to ?? '');
  const [weight, setWeight] = useState(String(ad?.weight ?? 1));
  const [popup, setPopup] = useState(ad?.popup ?? true);
  const [fee, setFee] = useState(ad?.fee_paise ? String(ad.fee_paise / 100) : '');
  const [refUnit, setRefUnit] = useState(ad?.referrer_unit_id ?? '');
  const [choice, setChoice] = useState(ad?.commission_choice ?? 'adjust');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!file) return setPreview(null);
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const adv = advertisers.find((a) => a.id === advId);
  // a picture belongs to one advertiser's folder
  const keptImage = ad && advId === ad.advertiser_id ? imagePath : null;
  const feePaise = fee ? parseRupeesToPaise(fee) : null;

  const save = async () => {
    if (fee && !feePaise) return toast.error(t('Enter a valid fee amount'));
    setBusy(true);
    try {
      const path = file ? await uploadAdImage(m.societyId, advId, file) : keptImage;
      await rpc('ad_save', {
        p_society: m.societyId,
        p_id: ad?.id ?? null,
        p_ad: {
          advertiser_id: advId,
          title,
          body,
          image_path: path,
          start_date: start,
          end_date: end,
          daily_from: from,
          daily_to: to,
          weight: Number(weight),
          popup,
          fee_paise: feePaise,
          referrer_unit_id: refUnit || null,
          commission_choice: refUnit ? choice : null,
        },
      });
      toast.success(ad ? t('Saved') : t('Saved as draft. Tap Publish when ready.'));
      onSaved();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{ad ? t('Edit ad') : t('New ad')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <Field label={t('Advertiser')}>
            <NativeSelect value={advId} onChange={(e) => setAdvId(e.target.value)}>
              <option value="">{t('Choose…')}</option>
              {advertisers.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.business_name}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label={t('Headline')}>
            <Input value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <Field label={t('Short text')} optional>
            <Textarea value={body} maxLength={160} onChange={(e) => setBody(e.target.value)} />
          </Field>
          <Field
            label={t('Banner image')}
            optional
            hint={t('Best size {{w}} × {{h}} pixels (JPG or PNG). With an image, the banner shows only the image.', {
              w: AD_IMAGE.width,
              h: AD_IMAGE.height,
            })}
          >
            <Input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </Field>
          {keptImage && !file && (
            <Button size="sm" variant="ghost" onClick={() => setImagePath(null)}>
              <Trash2 /> {t('Remove image')}
            </Button>
          )}
          <div>
            <p className="mb-1 text-[12.5px] font-semibold text-muted-foreground">{t('Preview')}</p>
            <AdCard
              imageUrl={preview}
              ad={{
                id: 'preview',
                title: title || t('Headline'),
                body: body || null,
                image_path: keptImage,
                business_name: adv?.business_name ?? '',
                category: adv?.category ?? 'other',
                phone: adv?.phone ?? null,
                address: adv?.address ?? null,
              }}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('Start date')}>
              <Input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
            </Field>
            <Field label={t('End date')}>
              <Input type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} />
            </Field>
            <Field label={t('Daily from')} optional>
              <Input type="time" value={from} onChange={(e) => setFrom(e.target.value)} />
            </Field>
            <Field label={t('Daily to')} optional>
              <Input type="time" value={to} onChange={(e) => setTo(e.target.value)} />
            </Field>
          </div>
          <Field label={t('How often in the banner')}>
            <NativeSelect value={weight} onChange={(e) => setWeight(e.target.value)}>
              <option value="1">{t('Normal')}</option>
              <option value="2">{t('2x more often')}</option>
              <option value="3">{t('3x more often')}</option>
            </NativeSelect>
          </Field>
          <label className="flex items-center justify-between gap-3 text-[14px] font-semibold">
            {t('Pop up once for every member')}
            <Switch checked={popup} onCheckedChange={setPopup} />
          </label>
          <Field label={t('Fee charged (₹)')} optional>
            <AmountInput value={fee} onChange={(e) => setFee(e.target.value)} />
          </Field>
          <Field label={t('Brought by flat')} optional>
            <UnitSelect units={units.data ?? []} placeholder={t('Nobody')} value={refUnit} onChange={(e) => setRefUnit(e.target.value)} />
          </Field>
          {refUnit && (
            <Field label={t('Their commission')}>
              <NativeSelect value={choice} onChange={(e) => setChoice(e.target.value as 'adjust' | 'society')}>
                <option value="adjust">{t('Adjust in their monthly payment')}</option>
                <option value="society">{t('Leave it with the society')}</option>
              </NativeSelect>
            </Field>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button onClick={() => void save()} loading={busy} disabled={!advId || title.trim().length < 2 || !start || !end}>
            {t('Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
