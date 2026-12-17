/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  /** The shop's name; see `lib/brand-config.ts`. */
  readonly VITE_APP_NAME?: string;
  readonly VITE_APP_SHORT_NAME?: string;
  readonly VITE_APP_TAGLINE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
