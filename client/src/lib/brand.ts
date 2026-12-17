import { resolveBrand } from './brand-config';

/**
 * Which shop this build belongs to, set in `client/.env` (or the environment
 * the build runs in) — see `.env.example`. Compiled into the bundle, so a change
 * needs a rebuild, like every `VITE_` value.
 *
 * Signed-in screens prefer the Business name from Settings → Business and fall
 * back to this. The API keeps its own `APP_NAME` for the places only it writes.
 */
export const BRAND = resolveBrand(import.meta.env);

export const APP_NAME = BRAND.name;
export const APP_SHORT_NAME = BRAND.shortName;
export const APP_TAGLINE = BRAND.tagline;
