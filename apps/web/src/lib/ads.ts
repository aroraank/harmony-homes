import { useQuery } from '@tanstack/react-query';
import { MAX_FILE_BYTES, signedUrl, uploadFile } from './files';
import { AppError, rpc } from './supabase';

/** Banner artwork size. Change these two numbers to change the shape of the Home box. */
export const AD_IMAGE = { width: 1200, height: 480 } as const;

/** Number members and advertisers call to book an advertisement. */
export const AD_ENQUIRY_PHONE = '9906090999';

export const AD_CATEGORIES: Record<string, string> = {
  grocery: 'Kirana and ration store',
  daily_use: 'Daily needs store',
  electrician: 'Electrician',
  plumber: 'Plumber',
  carpenter: 'Carpenter',
  builder: 'Builder',
  bank: 'Bank',
  credit_card: 'Credit card',
  other: 'Other',
};

export interface AdView {
  id: string;
  title: string;
  body: string | null;
  image_path: string | null;
  business_name: string;
  category: string;
  phone: string | null;
  address?: string | null;
}

export interface BoardAd extends AdView {
  weight: number;
  popup_pending: boolean;
}

export interface AdContact {
  name: string | null;
  phone: string | null;
}

export interface AdBoard {
  enabled: boolean;
  contact?: AdContact;
  commission_percent?: number;
  rotate_seconds?: number;
  ads: BoardAd[];
}

/**
 * Live ads for Home. Deliberately quiet: if the call fails (offline, or the database update has not been
 * applied yet) the Home page simply shows no ad box.
 */
export function useAdBoard(societyId: string) {
  return useQuery({
    queryKey: ['adBoard', societyId],
    queryFn: () => rpc<AdBoard>('ad_board', { p_society: societyId }),
    retry: false,
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });
}

export function useAdImage(path: string | null | undefined) {
  return useQuery({
    queryKey: ['adImage', path],
    queryFn: () => signedUrl(path!),
    enabled: !!path,
    staleTime: 45 * 60_000,
    retry: 1,
  });
}

/** Re-encode any picture as a JPEG that fits the upload limit (design exports are often large PNGs). */
async function toBannerJpeg(f: File): Promise<File> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(f.type))
    throw new AppError('Choose a JPG or PNG image.');
  const bmp = await createImageBitmap(f);
  const scale = Math.min(1, AD_IMAGE.width / bmp.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  const g = canvas.getContext('2d');
  if (!g) throw new AppError('Could not read that image.');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  for (const q of [0.9, 0.8, 0.65, 0.5]) {
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', q));
    if (blob && blob.size <= MAX_FILE_BYTES) return new File([blob], 'ad.jpg', { type: 'image/jpeg' });
  }
  throw new AppError('That image is too detailed to compress. Try a simpler one.');
}

export async function uploadAdImage(societyId: string, advertiserId: string, f: File): Promise<string> {
  return uploadFile(societyId, 'ads', advertiserId, await toBannerJpeg(f));
}
