import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useMember } from '@/lib/auth';
import { useAdBoard, type BoardAd } from '@/lib/ads';
import { useVehicleApprovals } from '@/lib/vehicleGate';
import { rpc } from '@/lib/supabase';
import { AdDialog } from './AdCard';

// at most one advertisement pop-up each time the app is opened
let shownThisOpening = false;

/** How long Home must stay free of other pop-ups before an ad may appear. */
const QUIET_MS = 3000;

/**
 * Pops up a newly published ad once per member. Ads always come last: they wait on the Home page until
 * no other dialog (notice, payment, vehicle, notification…) has been on screen for a few seconds, and
 * never appear while a guest vehicle is waiting at the gate.
 */
export function AdPopup() {
  const m = useMember();
  const qc = useQueryClient();
  const { pathname } = useLocation();
  const board = useAdBoard(m.societyId);
  const approvals = useVehicleApprovals(m.societyId);
  const [ad, setAd] = useState<BoardAd | null>(null);

  const next = board.data?.enabled ? board.data.ads.find((a) => a.popup_pending) : undefined;
  const gateWaiting = (approvals.data?.length ?? 0) > 0;
  const ready = pathname === '/' && !!next && !gateWaiting && !ad;

  useEffect(() => {
    if (!ready || shownThisOpening) return;
    let quietSince = Date.now();
    const timer = window.setInterval(() => {
      const busy =
        document.visibilityState !== 'visible' || !!document.querySelector('[role="dialog"], [role="alertdialog"]');
      if (busy) quietSince = Date.now();
      else if (Date.now() - quietSince >= QUIET_MS) {
        window.clearInterval(timer);
        shownThisOpening = true;
        setAd(next!);
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, [ready, next]);

  if (!ad) return null;
  const close = () => {
    setAd(null);
    void rpc('ad_popup_closed', { p_ad_id: ad.id })
      .then(() => qc.invalidateQueries({ queryKey: ['adBoard'] }))
      .catch(() => undefined); // not saved: it will be offered again the next time the app opens
  };
  return <AdDialog ad={ad} isNew onClose={close} />;
}
