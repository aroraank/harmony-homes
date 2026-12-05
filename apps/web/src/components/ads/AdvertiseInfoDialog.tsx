import { useTranslation } from 'react-i18next';
import { Phone } from 'lucide-react';
import { AD_ENQUIRY_PHONE } from '@/lib/ads';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';

/** Shown to would-be advertisers, most everyday needs first. */
const WHO_CAN_ADVERTISE = [
  'Kirana and ration store',
  'Daily needs store',
  'Bakery and cake shop',
  'Fast food and snacks',
  'Tiffin service',
  'Electrician',
  'Plumber',
  'Hardware and sanitary store',
  'Carpenter',
  'Painter',
  'Tile and marble work',
  'Builder and contractor',
  'Inverter and battery dealer',
  'WiFi and broadband',
  'Car and bike repair',
  'Car and bike washing',
  'Coaching and tuition centre',
  'Garments and boutique',
  'Caterers',
  'Birthday party planners',
  'Property dealer',
  'Banks and loans',
  'LIC and insurance agent',
  'Credit cards',
];

/** What an advertiser gets, who can book and how it is charged. */
export function AdvertiseInfoDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle className="pr-10">{t('Advertise with us')}</DialogTitle>
        <DialogDescription className="mt-1">{t('Reach the families of our society.')}</DialogDescription>

        <h3 className="mt-4 text-[13px] font-bold">{t('Who can advertise')}</h3>
        <ul className="mt-1.5 flex flex-wrap gap-1.5">
          {WHO_CAN_ADVERTISE.map((label) => (
            <li key={label} className="rounded-full bg-secondary px-2.5 py-1 text-[12px] font-semibold">
              {t(label)}
            </li>
          ))}
          <li className="px-1 py-1 text-[12px] font-bold text-primary">{t('and many more')}</li>
        </ul>

        <h3 className="mt-4 text-[13px] font-bold">{t('What you get')}</h3>
        <ul className="mt-1 list-disc space-y-1 pl-5 text-[13.5px]">
          <li>{t('A banner on the Home page of the app.')}</li>
          <li>{t('A large full-screen pop-up, shown once to each member when they open the app.')}</li>
        </ul>

        <h3 className="mt-4 text-[13px] font-bold">{t('Charges')}</h3>
        <p className="mt-1 text-[13.5px]">{t('Charges for 30 days will be disclosed by the Admin.')}</p>
        <p className="mt-2 rounded-xl border border-primary/30 bg-secondary px-3 py-2 text-[13.5px] font-bold">
          {t('Initial offer: book for 90 days and get 30% off.')}
        </p>
        <p className="mt-3 text-[12px] text-muted-foreground">
          {t('All advertising money goes to the society fund. Nobody keeps it personally.')}
        </p>

        <Button size="lg" asChild className="mt-4 w-full">
          <a href={`tel:+91${AD_ENQUIRY_PHONE}`}>
            <Phone /> {t('Contact Admin')} · {AD_ENQUIRY_PHONE}
          </a>
        </Button>
      </DialogContent>
    </Dialog>
  );
}
