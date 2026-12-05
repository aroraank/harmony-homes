import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Info, Megaphone, Phone } from 'lucide-react';
import { useAuth, useMember } from '@/lib/auth';
import { AD_ENQUIRY_PHONE, useAdBoard } from '@/lib/ads';
import { rotationOrder } from '@/lib/adRotation';
import { rpc } from '@/lib/supabase';
import { getLocal, setLocal } from '@/lib/storage';
import { cn } from '@/lib/utils';
import { Card } from '../ui/card';
import { Button } from '../ui/button';
import { AdCard, AdDialog } from './AdCard';
import { AdvertiseInfoDialog } from './AdvertiseInfoDialog';
import { SampleAdCard, SampleAdDialog } from './SampleAd';

// Each time the app is opened a different ad goes first. Fixed for as long as the app stays open.
let openingTurn: number | null = null;
function turnForThisOpening(): number {
  if (openingTurn === null) {
    openingTurn = (Number(getLocal('hh-ad-turn')) || 0) % 1_000_000;
    setLocal('hh-ad-turn', String(openingTurn + 1));
  }
  return openingTurn;
}

/** Shown while no advertisement is running. */
export function AdvertiseHereCard({ onInfoChange }: { onInfoChange?: (open: boolean) => void }) {
  const { t } = useTranslation();
  const [info, setInfoOpen] = useState(false);
  const setInfo = (open: boolean) => {
    setInfoOpen(open);
    onInfoChange?.(open);
  };
  return (
    <Card className="flex h-full min-h-[136px] w-full min-w-0 flex-col items-center justify-center gap-1.5 border-2 border-dashed border-primary/40 bg-gradient-to-br from-secondary to-card px-3 py-3 text-center">
      <p className="flex items-center gap-2 text-[19px] font-extrabold leading-tight text-primary">
        <Megaphone className="size-5 shrink-0" />
        {t('Advertise here')}
      </p>
      <p className="text-[13.5px] font-bold leading-tight">
        {t('Contact Admin')} · <span className="tabular whitespace-nowrap">{AD_ENQUIRY_PHONE}</span>
      </p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button size="sm" asChild className="px-5">
          <a href={`tel:+91${AD_ENQUIRY_PHONE}`}>
            <Phone /> {t('Call')}
          </a>
        </Button>
        <Button size="sm" variant="outline" className="border-2 border-primary px-4 text-primary shadow-sm" onClick={() => setInfo(true)}>
          <Info /> {t('View details')}
        </Button>
      </div>
      <p className="text-[11px] leading-tight text-muted-foreground">{t('Ad money goes to society funds')}</p>
      {info && <AdvertiseInfoDialog onClose={() => setInfo(false)} />}
    </Card>
  );
}

/** While nobody is advertising, Home slides between the "Advertise here" box and a sample advertisement. */
function EmptyAdSpot() {
  const { t } = useTranslation();
  const [slide, setSlide] = useState(0);
  const [info, setInfo] = useState(false);
  const [sampleOpen, setSampleOpen] = useState(false);
  const paused = info || sampleOpen;

  useEffect(() => {
    if (paused) return;
    const id = window.setTimeout(() => {
      if (document.visibilityState === 'visible') setSlide((s) => 1 - s);
    }, 2500);
    return () => window.clearTimeout(id);
  }, [slide, paused]);

  // both slides share one grid cell, so the page below never jumps when they change
  const cell = (i: number) =>
    cn('col-start-1 row-start-1 min-w-0 transition-opacity duration-300', slide === i ? 'opacity-100' : 'invisible opacity-0');
  return (
    <section aria-label={t('Advertisement')}>
      <div className="grid grid-cols-1">
        <div className={cell(0)}>
          <AdvertiseHereCard onInfoChange={setInfo} />
        </div>
        <div className={cn(cell(1), 'self-center')}>
          <SampleAdCard onOpen={() => setSampleOpen(true)} />
        </div>
      </div>
      <div className="mt-1.5 flex justify-center gap-1">
        {[t('Advertise here'), t('Sample advertisement')].map((label, i) => (
          <button key={label} type="button" aria-label={label} aria-current={slide === i} onClick={() => setSlide(i)} className="p-1">
            <span className={cn('block h-1.5 rounded-full transition-all', slide === i ? 'w-4 bg-primary' : 'w-1.5 bg-muted-foreground/30')} />
          </button>
        ))}
      </div>
      {sampleOpen && <SampleAdDialog onClose={() => setSampleOpen(false)} />}
    </section>
  );
}

export function HomeAdSpot() {
  const m = useMember();
  const { viewOnly } = useAuth();
  const { t } = useTranslation();
  const q = useAdBoard(m.societyId);
  const order = useMemo(() => rotationOrder(q.data?.ads ?? []), [q.data]);
  const [step, setStep] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const counted = useRef(new Set<string>());

  const seconds = q.data?.rotate_seconds ?? 6;
  const turns = order.length;
  const index = turns ? (turnForThisOpening() + step) % turns : 0;
  const current = turns ? order[index] : undefined;

  useEffect(() => {
    if (turns < 2 || openId) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') setStep((s) => s + 1);
    }, seconds * 1000);
    return () => window.clearInterval(id);
  }, [turns, seconds, openId, step]);

  const currentId = current?.id;
  useEffect(() => {
    if (!currentId || viewOnly || counted.current.has(currentId)) return;
    counted.current.add(currentId);
    void rpc('ad_record_view', { p_ad_id: currentId }).catch(() => counted.current.delete(currentId));
  }, [currentId, viewOnly]);

  if (!q.data?.enabled) return null;
  if (!current) return <EmptyAdSpot />;

  const ads = q.data.ads;
  const opened = ads.find((a) => a.id === openId);
  return (
    <section aria-label={t('Advertisement')}>
      <AdCard key={current.id} ad={current} onOpen={() => setOpenId(current.id)} className="animate-fade-up" />
      {ads.length > 1 && (
        <div className="mt-1.5 flex justify-center gap-1" aria-hidden>
          {ads.map((a) => (
            <span
              key={a.id}
              className={cn('h-1.5 rounded-full transition-all', a.id === current.id ? 'w-4 bg-primary' : 'w-1.5 bg-muted-foreground/30')}
            />
          ))}
        </div>
      )}
      {opened && <AdDialog ad={opened} onClose={() => setOpenId(null)} />}
    </section>
  );
}
