import { useTranslation } from 'react-i18next';
import type { AdView } from '@/lib/ads';
import { AdCard, AdDialog } from './AdCard';

const SAMPLE_IMAGE = '/sample-ad.svg';

/** A made-up advertisement shown while nobody is advertising, so people can see what they would get. */
function useSampleAd(): AdView {
  const { t } = useTranslation();
  return {
    id: 'sample',
    title: t('Your Shop Name'),
    body: t('Your offer and details will be shown here. Contact the admin to book this space.'),
    image_path: null,
    business_name: t('Your Shop Name'),
    category: 'daily_use',
    phone: '9876543210', // dummy number, only to show where the advertiser's number appears
    address: t('Your full shop address will be shown here'),
  };
}

export function SampleAdCard({ onOpen }: { onOpen: () => void }) {
  return <AdCard ad={useSampleAd()} imageUrl={SAMPLE_IMAGE} onOpen={onOpen} sample />;
}

export function SampleAdDialog({ onClose }: { onClose: () => void }) {
  return <AdDialog ad={useSampleAd()} imageUrl={SAMPLE_IMAGE} onClose={onClose} sample />;
}
