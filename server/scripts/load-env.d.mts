/**
 * Types for `load-env.mjs`.
 *
 * The loader stays plain JavaScript because the scripts that use it — and
 * `prisma.config.ts`, which the Prisma CLI loads before anything is compiled —
 * run straight from source with no build step. This file lets the one
 * TypeScript caller import it without an implicit `any`.
 */
export declare function loadServerEnv(serverRoot: string): void;
