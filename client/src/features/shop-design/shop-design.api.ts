import { apiRequest } from '@/lib/api';

export type Position = 'left' | 'center' | 'right';
export type Ink = 'auto' | 'white' | 'dark';
export type ItemStyle = 'products' | 'picture' | 'plain';

export interface TopLine {
  on: boolean;
  text: string;
  pos: Position;
  /** `#RRGGBB` */
  bg: string;
  ink: Ink;
}

/** The colours of the whole shop, and what it says about itself. */
export interface ShopLook {
  /** `#RRGGBB`: the logo tile, the main buttons and the bottom of the page. */
  main: string;
  /** `#RRGGBB`: the shelf under the packs and the buttons on dark colours. */
  second: string;
  /** Under the name at the bottom of every page. Empty: the shop lists what it sells. */
  about: string;
}

/** A banner or an offer poster. */
export interface DesignItem {
  id: string;
  on: boolean;
  style: ItemStyle;
  heading: string;
  text: string;
  button: string;
  opens: { to: 'products' | 'quick' | 'category' | 'product'; id: string | null };
  pos: Position;
  bg: string;
  ink: Ink;
  /** Product ids, in the order they are shown. */
  products: string[];
  picture: string | null;
  phonePicture: string | null;
  /** What the picture says, for who cannot see it. */
  alt: string;
  /** `yyyy-mm-dd`, first and last day; null for no limit. */
  from: string | null;
  until: string | null;
}

export interface ShopDesign {
  look: ShopLook;
  line: TopLine;
  banners: DesignItem[];
  posters: DesignItem[];
}

export interface PublishedShopDesign {
  /** 0 while nothing has been published. */
  version: number;
  content: ShopDesign;
  updatedAt: string | null;
  updatedBy: string | null;
  /** Today in the shop's time zone, which the first and last days go by. */
  today: string;
  uploadsEnabled: boolean;
}

export const shopDesignQueryKey = ['shop-design'] as const;

export const fetchShopDesign = (signal?: AbortSignal) => apiRequest<PublishedShopDesign>('/shop-design', { signal });

export const publishShopDesign = (body: { version: number; content: ShopDesign }) =>
  apiRequest<PublishedShopDesign>('/shop-design', { method: 'PUT', body });

export function uploadShopPicture(file: File) {
  const body = new FormData();
  body.append('picture', file);
  return apiRequest<{ url: string }>('/shop-design/pictures', { method: 'POST', body });
}
