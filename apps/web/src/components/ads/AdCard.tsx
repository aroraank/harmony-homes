import { useTranslation } from 'react-i18next';
import { MapPin, Megaphone, Phone } from 'lucide-react';
import { AD_CATEGORIES, AD_ENQUIRY_PHONE, AD_IMAGE, useAdImage, type AdView } from '@/lib/ads';
import { cn } from '@/lib/utils';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';

/** The banner exactly as members see it. Also used for the admin and advertiser previews. */
export function AdCard({
  ad,
  onOpen,
  imageUrl,
  className,
  sample,
}: {
  ad: AdView;
  onOpen?: () => void;
  /** a not-yet-uploaded picture, for the admin preview */
  imageUrl?: string | null;
  className?: string;
  /** the made-up example, not a paid ad */
  sample?: boolean;
}) {
  const { t } = useTranslation();
  const img = useAdImage(imageUrl ? null : ad.image_path);
  const src = imageUrl ?? img.data;
  const hasImage = !!(imageUrl || ad.image_path) && !img.isError;
  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={!onOpen}
      aria-label={t('Advertisement') + ': ' + ad.business_name + ' — ' + ad.title}
      className={cn(
        'relative block w-full overflow-hidden rounded-2xl border bg-gradient-to-br from-secondary to-card text-left shadow-card',
        onOpen && 'cursor-pointer',
        className,
      )}
    >
      <span className="block w-full" style={{ aspectRatio: `${AD_IMAGE.width} / ${AD_IMAGE.height}` }}>
        {hasImage ? (
          src && <img src={src} alt={ad.title} className="size-full object-contain" />
        ) : (
          <span className="flex size-full flex-col justify-center gap-1 px-4 pb-2 pt-5">
            <span className="line-clamp-2 break-words text-[17px] font-extrabold leading-tight">{ad.title}</span>
            {ad.body && <span className="line-clamp-2 break-words text-[12.5px] leading-snug">{ad.body}</span>}
            <span className="truncate text-[11.5px] font-semibold text-primary">{ad.business_name}</span>
          </span>
        )}
      </span>
      <span className="absolute left-2 top-2 rounded-full bg-black/55 px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-wider text-white">
        {sample ? t('Sample') : t('Ad')}
      </span>
      {(ad.phone || ad.address) && (
        <span className="block space-y-0.5 border-t bg-card px-3 py-1.5 text-[12px] leading-snug">
          {ad.phone && (
            <span className="flex items-center gap-1.5 font-bold">
              <Phone className="size-3.5 shrink-0 text-primary" />
              <span className="min-w-0 truncate">
                {ad.business_name} · <span className="tabular">{ad.phone}</span>
              </span>
            </span>
          )}
          {ad.address && (
            <span className="flex items-start gap-1.5 text-muted-foreground">
              <MapPin className="mt-0.5 size-3.5 shrink-0 text-primary" />
              <span className="line-clamp-2 min-w-0 break-words">{ad.address}</span>
            </span>
          )}
        </span>
      )}
    </button>
  );
}

/** Full-screen pop-up for one ad. Always closable. */
export function AdDialog({
  ad,
  isNew,
  onClose,
  imageUrl,
  sample,
}: {
  ad: AdView;
  isNew?: boolean;
  onClose: () => void;
  imageUrl?: string;
  sample?: boolean;
}) {
  const { t } = useTranslation();
  const img = useAdImage(ad.image_path);
  const src = imageUrl ?? (ad.image_path ? img.data : undefined);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-0 h-[100dvh] max-h-none rounded-none sm:inset-0 sm:max-w-none sm:translate-x-0 sm:translate-y-0 sm:rounded-none">
        <div className="mx-auto flex min-h-full w-full max-w-lg flex-col justify-center">
          <p className="mb-2 flex items-center gap-1.5 pr-10 text-[11.5px] font-bold uppercase tracking-wider text-muted-foreground">
            <Megaphone className="size-4" /> {sample ? t('Sample advertisement') : isNew ? t('New advertisement') : t('Advertisement')}
          </p>
          {src && (
            <img src={src} alt={ad.title} className="mb-3 max-h-[55dvh] w-full rounded-2xl border object-contain" />
          )}
          <DialogTitle className="break-words text-xl">{ad.title}</DialogTitle>
          <DialogDescription className="mt-1 break-words">
            {ad.business_name} · {t(AD_CATEGORIES[ad.category] ?? 'Other')}
          </DialogDescription>
          {ad.body && <p className="mt-3 whitespace-pre-line break-words text-[14.5px]">{ad.body}</p>}
          {ad.address && (
            <p className="mt-3 flex items-start gap-2 text-[14px] font-semibold">
              <MapPin className="mt-0.5 size-4 shrink-0 text-primary" />
              <span className="min-w-0 break-words">{ad.address}</span>
            </p>
          )}
          <p className="mt-3 text-[11.5px] text-muted-foreground">
            {sample
              ? t('This is only a sample to show how your advertisement will look.')
              : t('This is a paid advertisement. The society does not guarantee the product or service.')}
          </p>
          <div className="mt-4 grid grid-cols-1 gap-2">
            {sample && (
              <Button size="lg" asChild className="min-w-0 px-3 text-[14.5px]">
                <a href={`tel:+91${AD_ENQUIRY_PHONE}`}>
                  <Phone /> {t('Contact Admin')} · {AD_ENQUIRY_PHONE}
                </a>
              </Button>
            )}
            {!sample && ad.phone && (
              <Button size="lg" asChild>
                <a href={`tel:+91${ad.phone}`}>
                  <Phone /> {t('Call {{n}}', { n: ad.phone })}
                </a>
              </Button>
            )}
            <Button size="lg" variant="outline" onClick={onClose}>
              {t('Close')}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
