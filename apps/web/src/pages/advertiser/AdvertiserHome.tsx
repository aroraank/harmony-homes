import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Eye, KeyRound, LogOut, Phone } from 'lucide-react';
import { formatDate } from '@harmony/shared';
import { useAuth } from '@/lib/auth';
import { rpc } from '@/lib/supabase';
import { setLanguage } from '@/lib/i18n';
import { AD_ENQUIRY_PHONE, type AdContact, type AdView } from '@/lib/ads';
import { brand } from '@/brand';
import { AdCard, AdDialog } from '@/components/ads/AdCard';
import { Splash } from '@/components/Splash';
import { EmptyState, QueryState } from '@/components/States';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

interface AdvertiserAd extends AdView {
  start_date: string;
  end_date: string;
  daily_from: string | null;
  daily_to: string | null;
  popup: boolean;
  status: 'published' | 'paused';
  live: boolean;
  expired: boolean;
  flats_seen: number;
  days_seen: number;
}

interface AdvertiserData {
  business_name: string;
  society_name: string;
  total_flats: number;
  contact: AdContact;
  ads: AdvertiserAd[];
}

/** Read-only screen for an advertiser login. Anyone else without a membership sees `fallback`. */
export default function AdvertiserHome({ fallback }: { fallback: ReactNode }) {
  const { ctx } = useAuth();
  const who = useQuery({
    queryKey: ['advertiserCtx', ctx?.user_id],
    queryFn: () => rpc<{ login_id: string } | null>('my_advertiser_context'),
    retry: 1,
  });
  if (who.isLoading) return <Splash />;
  if (!who.data) return <>{fallback}</>;
  return <AdvertiserScreen />;
}

function AdvertiserScreen() {
  const { t, i18n } = useTranslation();
  const { ctx, signOut } = useAuth();
  const [popup, setPopup] = useState<AdvertiserAd | null>(null);
  const q = useQuery({
    queryKey: ['advertiserDashboard', ctx?.user_id],
    queryFn: () => rpc<AdvertiserData>('advertiser_dashboard'),
    refetchInterval: 5 * 60_000,
  });
  const hindi = i18n.language === 'hi';

  return (
    <div className="mx-auto flex min-h-dvh max-w-3xl flex-col">
      <header className="hero-gradient safe-top sticky top-0 z-30 text-white shadow-md">
        <div className="flex h-14 items-center gap-2.5 px-4">
          <img src={brand.logo} alt="" className="size-8 rounded-[10px] ring-1 ring-white/30" />
          <div className="min-w-0 flex-1 leading-tight">
            <div className="text-[15px] font-extrabold">{brand.name}</div>
            <div className="truncate text-[11.5px] text-white/80">{t('Advertiser view — read only')}</div>
          </div>
          <button
            type="button"
            onClick={() => setLanguage(hindi ? 'en' : 'hi')}
            className="grid size-11 cursor-pointer place-items-center rounded-full text-[15px] font-extrabold hover:bg-white/15"
            aria-label={hindi ? 'Switch to English' : 'हिन्दी में बदलें'}
          >
            {hindi ? 'En' : 'अ'}
          </button>
        </div>
      </header>

      <main className="flex-1 space-y-4 px-4 pb-10 pt-4">
        <QueryState query={q}>
          {(d) => (
            <div className="space-y-4">
              <div>
                <h1 className="break-words text-2xl font-extrabold tracking-tight">{d.business_name}</h1>
                <p className="text-[13px] text-muted-foreground">
                  {t('Your advertisements in {{s}}, shown the way members see them.', { s: d.society_name })}
                </p>
              </div>

              {d.ads.length === 0 && <EmptyState title={t('No advertisement is published yet.')} />}

              {d.ads.map((a) => (
                <Card key={a.id} className="space-y-3 p-3.5">
                  <AdCard ad={a} onOpen={() => setPopup(a)} />
                  <div className="flex flex-wrap items-center gap-2">
                    {a.expired ? (
                      <Badge variant="muted">{t('Finished')}</Badge>
                    ) : a.status === 'paused' ? (
                      <Badge variant="warning">{t('Paused')}</Badge>
                    ) : a.live ? (
                      <Badge variant="success">{t('Showing now')}</Badge>
                    ) : (
                      <Badge variant="muted">{t('Not showing right now')}</Badge>
                    )}
                    <span className="text-[12.5px] text-muted-foreground">
                      {formatDate(a.start_date)} – {formatDate(a.end_date)}
                      {a.daily_from ? ` · ${a.daily_from}–${a.daily_to}` : ''}
                    </span>
                  </div>
                  <p className="text-[14px] font-bold">
                    {t('Seen by {{n}} of {{total}} flats, over {{days}} day(s)', {
                      n: a.flats_seen,
                      total: d.total_flats,
                      days: a.days_seen,
                    })}
                  </p>
                  <Button variant="outline" size="sm" onClick={() => setPopup(a)}>
                    <Eye /> {t('See the pop-up')}
                  </Button>
                </Card>
              ))}

              <Button variant="secondary" className="w-full" asChild>
                <a href={`tel:+91${AD_ENQUIRY_PHONE}`}>
                  <Phone /> {t('Contact Admin')} · {AD_ENQUIRY_PHONE}
                </a>
              </Button>
            </div>
          )}
        </QueryState>

        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" asChild>
            <Link to="/change-password">
              <KeyRound /> {t('Change PIN')}
            </Link>
          </Button>
          <Button variant="ghost" onClick={() => void signOut()}>
            <LogOut /> {t('Sign out')}
          </Button>
        </div>
      </main>
      {popup && <AdDialog ad={popup} onClose={() => setPopup(null)} />}
    </div>
  );
}
