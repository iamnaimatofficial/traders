import type { Config } from 'tailwindcss';

/**
 * Design tokens.
 *
 * Colours are declared as CSS custom properties in `src/styles/globals.css` and
 * referenced here. Components use semantic names — `bg-surface`, `text-ink-muted`,
 * `border-line-strong` — so the palette, including a future dark theme, changes
 * in one file without touching markup.
 *
 * The `primary / secondary / card / muted / destructive / ring` group at the
 * bottom is the original naming, retained because ~40 files use it. Those are
 * `var()` aliases of the semantic set, so they cannot drift out of sync. Do not
 * use them in new code.
 */
export default {
  /**
   * The dark theme is a class on the document root, not a media query.
   *
   * `media` would make the OS the only possible answer, and this is shop-floor
   * software: the same machine is used under bright daylight and at night, by
   * people who do not administer it. `lib/theme.tsx` still honours the OS as
   * its default, so `system` behaves exactly like `media` until someone
   * deliberately chooses otherwise.
   */
  darkMode: ["class"],
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    container: { center: true, padding: '1rem', screens: { '2xl': '1480px' } },
    extend: {
      colors: {
        canvas: 'hsl(var(--canvas))',
        overlay: 'hsl(var(--overlay))',

        surface: {
          DEFAULT: 'hsl(var(--surface))',
          sunken: 'hsl(var(--surface-sunken))',
          raised: 'hsl(var(--surface-raised))',
        },
        ink: {
          DEFAULT: 'hsl(var(--ink))',
          muted: 'hsl(var(--ink-muted))',
          subtle: 'hsl(var(--ink-subtle))',
          inverse: 'hsl(var(--ink-inverse))',
        },
        brand: {
          DEFAULT: 'hsl(var(--brand))',
          hover: 'hsl(var(--brand-hover))',
          active: 'hsl(var(--brand-active))',
          ink: 'hsl(var(--brand-ink))',
          surface: 'hsl(var(--brand-surface))',
        },
        focus: {
          DEFAULT: 'hsl(var(--focus))',
          halo: 'hsl(var(--focus-halo))',
        },
        line: {
          DEFAULT: 'hsl(var(--line))',
          subtle: 'hsl(var(--line-subtle))',
          strong: 'hsl(var(--line-strong))',
          inverse: 'hsl(var(--line-inverse))',
        },

        danger: {
          DEFAULT: 'hsl(var(--danger))',
          solid: 'hsl(var(--danger-solid))',
          surface: 'hsl(var(--danger-surface))',
          line: 'hsl(var(--danger-line))',
        },
        info: {
          DEFAULT: 'hsl(var(--info))',
          solid: 'hsl(var(--info-solid))',
          surface: 'hsl(var(--info-surface))',
          line: 'hsl(var(--info-line))',
        },

        paper: {
          DEFAULT: 'hsl(var(--paper))',
          ink: 'hsl(var(--paper-ink))',
          muted: 'hsl(var(--paper-muted))',
          line: 'hsl(var(--paper-line))',
          warning: 'hsl(var(--paper-warning))',
          'warning-surface': 'hsl(var(--paper-warning-surface))',
        },
        avatar: {
          violet: 'hsl(var(--avatar-violet))',
          'violet-surface': 'hsl(var(--avatar-violet-surface))',
        },

        sidebar: {
          DEFAULT: 'hsl(var(--sidebar-surface))',
          surface: 'hsl(var(--sidebar-surface))',
          'surface-top': 'hsl(var(--sidebar-surface-top))',
          'surface-bottom': 'hsl(var(--sidebar-surface-bottom))',
          raised: 'hsl(var(--sidebar-raised))',
          hover: 'hsl(var(--sidebar-item-hover))',
          active: 'hsl(var(--sidebar-item-active))',
          ink: 'hsl(var(--sidebar-ink))',
          'ink-muted': 'hsl(var(--sidebar-ink-muted))',
          'ink-subtle': 'hsl(var(--sidebar-ink-subtle))',
          line: 'hsl(var(--sidebar-line))',
          brand: 'hsl(var(--sidebar-brand))',
          marker: 'hsl(var(--sidebar-marker))',
          danger: 'hsl(var(--sidebar-danger))',
          warning: 'hsl(var(--sidebar-warning))',
          focus: 'hsl(var(--sidebar-focus))',
          foreground: 'hsl(var(--sidebar-ink))',
        },

        chart: {
          1: 'hsl(var(--chart-1))',
          2: 'hsl(var(--chart-2))',
          3: 'hsl(var(--chart-3))',
          4: 'hsl(var(--chart-4))',
          5: 'hsl(var(--chart-5))',
          profit: 'hsl(var(--chart-profit))',
          bar: 'hsl(var(--chart-bar))',
          'bar-strong': 'hsl(var(--chart-bar-strong))',
          grid: 'hsl(var(--chart-grid))',
          axis: 'hsl(var(--chart-axis))',
          surface: 'hsl(var(--chart-surface))',
        },

        /* Status tokens keep a legacy `foreground` key so existing
           `bg-success text-success-foreground` call sites keep working. */
        success: {
          DEFAULT: 'hsl(var(--success))',
          solid: 'hsl(var(--success-solid))',
          surface: 'hsl(var(--success-surface))',
          line: 'hsl(var(--success-line))',
          foreground: 'hsl(var(--success-foreground))',
        },
        warning: {
          DEFAULT: 'hsl(var(--warning))',
          solid: 'hsl(var(--warning-solid))',
          surface: 'hsl(var(--warning-surface))',
          line: 'hsl(var(--warning-line))',
          'solid-ink': 'hsl(var(--warning-solid-ink))',
          foreground: 'hsl(var(--warning-foreground))',
        },
        accent: {
          DEFAULT: 'hsl(var(--accent))',
          hover: 'hsl(var(--accent-hover))',
          active: 'hsl(var(--accent-active))',
          ink: 'hsl(var(--accent-ink))',
          surface: 'hsl(var(--accent-surface))',
          line: 'hsl(var(--accent-line))',
          /* The vivid emerald fill and the only ink that may sit on it. White
             on `accent-solid` measures 2.5:1 — never a valid pairing — which is
             why the ink has a token of its own rather than being left to the
             call site. */
          solid: 'hsl(var(--accent-solid))',
          'solid-ink': 'hsl(var(--accent-solid-ink))',
          foreground: 'hsl(var(--accent-foreground))',
        },

        /* ── LEGACY ALIASES — resolved through the semantic set above.
              Retained so no screen breaks; not for use in new code. ── */
        border: 'hsl(var(--border))',
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        primary: { DEFAULT: 'hsl(var(--primary))', foreground: 'hsl(var(--primary-foreground))' },
        secondary: { DEFAULT: 'hsl(var(--secondary))', foreground: 'hsl(var(--secondary-foreground))' },
        destructive: { DEFAULT: 'hsl(var(--destructive))', foreground: 'hsl(var(--destructive-foreground))' },
        muted: { DEFAULT: 'hsl(var(--muted))', foreground: 'hsl(var(--muted-foreground))' },
        card: { DEFAULT: 'hsl(var(--card))', foreground: 'hsl(var(--card-foreground))' },
      },

      /**
       * One knob drives the whole ladder. The base moves 10px to 8px and the
       * ladder is re-anchored so every class already in use keeps its current
       * value (`rounded-sm` 6, `rounded-md` 8, `rounded-lg` 10) while `xs`, `xl`
       * and `2xl` become available. Radius is therefore a per-component decision
       * later, never a surprise in the foundation.
       */
      borderRadius: {
        xs: 'calc(var(--radius) - 4px)',
        sm: 'calc(var(--radius) - 2px)',
        DEFAULT: 'calc(var(--radius) - 2px)',
        md: 'var(--radius)',
        lg: 'calc(var(--radius) + 2px)',
        xl: 'calc(var(--radius) + 4px)',
        '2xl': 'calc(var(--radius) + 8px)',
        /* The navy and emerald levels: the Today panel, a panel, and a control
           or icon chip. Fixed rather than derived from --radius, because each
           marks a level of the layout, not a step on one scale. */
        hero: '22px',
        panel: '18px',
        control: '11px',
      },

      /* Navy-tinted, never pure black: a black shadow over a warm-neutral canvas
         reads as dirt. `sm`, `lg` and `2xl` are deliberately overridden because
         Card, the chart tooltips and Dialog already use those names. */
      boxShadow: {
        xs: '0 1px 2px 0 hsl(var(--shadow-color) / 0.05)',
        sm: '0 1px 2px -1px hsl(var(--shadow-color) / 0.08), 0 1px 3px 0 hsl(var(--shadow-color) / 0.05)',
        DEFAULT: '0 1px 3px 0 hsl(var(--shadow-color) / 0.07), 0 1px 2px -1px hsl(var(--shadow-color) / 0.06)',
        md: '0 2px 4px -2px hsl(var(--shadow-color) / 0.07), 0 4px 8px -2px hsl(var(--shadow-color) / 0.08)',
        lg: '0 4px 6px -4px hsl(var(--shadow-color) / 0.07), 0 10px 18px -6px hsl(var(--shadow-color) / 0.10)',
        xl: '0 8px 12px -6px hsl(var(--shadow-color) / 0.08), 0 18px 32px -10px hsl(var(--shadow-color) / 0.14)',
        '2xl': '0 8px 12px -6px hsl(var(--shadow-color) / 0.10), 0 24px 48px -12px hsl(var(--shadow-color) / 0.20)',
        none: 'none',
        /* Raised panels: a hairline of contact shadow plus a long, soft fall. */
        panel: '0 1px 2px hsl(var(--shadow-color) / 0.04), 0 14px 32px -16px hsl(var(--shadow-color) / 0.18)',
        /* The navy Today panel, the one surface that sits highest. */
        hero: '0 30px 56px -28px hsl(var(--shadow-color) / 0.7)',
        /* A primary button: a lit top edge and a short drop, so it reads as pressable. */
        button:
          'inset 0 1px 0 rgb(255 255 255 / 0.14), 0 1px 2px hsl(var(--shadow-color) / 0.3), 0 10px 20px -10px hsl(var(--shadow-color) / 0.75)',
        /* Inputs and the search box sit below the surface. */
        sunken: 'inset 0 1px 2px hsl(var(--shadow-color) / 0.07)',
      },

      fontFamily: {
        sans: ['InterVariable', 'InterFallback', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },

      /* Semantic type scale. The numeric scale is left intact because this is
         `extend`, so no existing class breaks; new code uses these names and the
         ad-hoc `text-[10px]` / `text-[11px]` values go away. */
      fontSize: {
        display: ['2rem', { lineHeight: '2.375rem', letterSpacing: '-0.02em', fontWeight: '600' }],
        h1: ['1.5rem', { lineHeight: '1.875rem', letterSpacing: '-0.018em', fontWeight: '600' }],
        h2: ['1.125rem', { lineHeight: '1.625rem', letterSpacing: '-0.012em', fontWeight: '600' }],
        h3: ['0.9375rem', { lineHeight: '1.375rem', letterSpacing: '-0.006em', fontWeight: '600' }],
        body: ['0.875rem', { lineHeight: '1.375rem', letterSpacing: '0em', fontWeight: '400' }],
        'body-sm': ['0.8125rem', { lineHeight: '1.25rem', letterSpacing: '0em', fontWeight: '400' }],
        caption: ['0.75rem', { lineHeight: '1.125rem', letterSpacing: '0.004em', fontWeight: '400' }],
        overline: ['0.6875rem', { lineHeight: '1rem', letterSpacing: '0.08em', fontWeight: '600' }],
      },

      spacing: {
        4.5: '1.125rem',
        13: '3.25rem',
        18: '4.5rem',
        header: 'var(--shell-header-h)',
        sidebar: 'var(--shell-sidebar-w)',
        rail: 'var(--shell-rail-w)',
      },
      maxWidth: { shell: 'var(--shell-max)' },
      width: { sidebar: 'var(--shell-sidebar-w)', rail: 'var(--shell-rail-w)' },

      zIndex: { base: '0', sticky: '10', header: '20', sidebar: '30', dropdown: '35', overlay: '40', toast: '60' },

      /* Any stray ring utility now lands on the focus hue rather than brand navy. */
      ringColor: { DEFAULT: 'hsl(var(--focus))' },
      ringOffsetColor: { DEFAULT: 'hsl(var(--canvas))' },
      outlineColor: { DEFAULT: 'hsl(var(--focus))' },

      keyframes: {
        'fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
        'scale-in': { from: { opacity: '0', transform: 'scale(.98)' }, to: { opacity: '1', transform: 'scale(1)' } },
        'slide-up': { from: { opacity: '0', transform: 'translateY(1.5rem)' }, to: { opacity: '1', transform: 'translateY(0)' } },
        'slide-in-left': { from: { transform: 'translateX(-100%)' }, to: { transform: 'translateX(0)' } },
        // The startup splash: a slow breathing ring behind the brand mark, and
        // an indeterminate bar sweeping the track. Both collapse to a static
        // frame under `prefers-reduced-motion` via the global rule in
        // globals.css, so neither needs its own reduced-motion variant.
        'workspace-pulse': {
          '0%, 100%': { opacity: '0.45', transform: 'scale(0.92)' },
          '50%': { opacity: '1', transform: 'scale(1.06)' },
        },
        'workspace-bar': {
          '0%': { transform: 'translateX(-100%)' },
          '50%': { transform: 'translateX(60%)' },
          '100%': { transform: 'translateX(240%)' },
        },
      },
      animation: {
        'fade-in': 'fade-in .14s ease-out',
        'scale-in': 'scale-in .14s cubic-bezier(.2,.8,.3,1)',
        'slide-up': 'slide-up .2s cubic-bezier(.2,.8,.3,1)',
        'slide-in-left': 'slide-in-left .18s cubic-bezier(.2,.8,.3,1)',
        'workspace-pulse': 'workspace-pulse 1.8s ease-in-out infinite',
        'workspace-bar': 'workspace-bar 1.3s ease-in-out infinite',
      },
      transitionDuration: { DEFAULT: '140ms' },
    },
  },
  plugins: [],
} satisfies Config;
