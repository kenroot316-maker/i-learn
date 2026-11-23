import type { Config } from 'tailwindcss';

/**
 * I-LEARN Campus visual tokens.
 * Shared by the landing page, sign-in, and every role workspace.
 */
const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          DEFAULT: '#18384d',
          strong: '#122e40',
          subtle: '#e8eff2',
        },
        ink: {
          DEFAULT: '#193344',
          2: '#536a78',
          3: '#718591',
        },
        canvas: '#f3f6f7',
        paper: '#ffffff',
        surface: '#edf2f4',
        field: '#f8fafb',
        hairline: '#d5e0e5',
        accent: {
          DEFAULT: '#146b65',
          hover: '#105a55',
          subtle: 'rgba(20,107,101,0.09)',
        },
        success: '#24734d',
        warning: '#95601b',
        danger: {
          DEFAULT: '#b54747',
          subtle: 'rgba(181,71,71,0.07)',
        },
      },
      fontFamily: {
        sans: [
          'ui-sans-serif',
          'system-ui',
          '-apple-system',
          'BlinkMacSystemFont',
          'Segoe UI',
          'sans-serif',
        ],
      },
      fontSize: {
        "page-title": ["1.75rem", { lineHeight: "1.2", letterSpacing: "-0.03em", fontWeight: "700" }],
        "section-title": ["1.125rem", { lineHeight: "1.35", letterSpacing: "-0.02em", fontWeight: "700" }],
        "card-title": ["0.9375rem", { lineHeight: "1.4", fontWeight: "600" }],
        body: ["0.875rem", { lineHeight: "1.5" }],
        "body-lg": ["0.9375rem", { lineHeight: "1.55" }],
        table: ["0.875rem", { lineHeight: "1.45" }],
        label: ["0.8125rem", { lineHeight: "1.35", fontWeight: "600" }],
        meta: ["0.75rem", { lineHeight: "1.4" }],
        kpi: ["clamp(1.5rem, 2.2vw, 1.875rem)", { lineHeight: "1.05", letterSpacing: "-0.03em", fontWeight: "700" }],
      },
      borderRadius: {
        apple: '10px',
        'apple-lg': '12px',
      },
      boxShadow: {
        panel: '0 1px 2px rgba(25,51,68,0.04), 0 4px 14px rgba(25,51,68,0.035)',
        apple: '0 2px 12px rgba(25,51,68,0.055)',
        'apple-lg': '0 12px 32px rgba(25,51,68,0.12)',
        'apple-sm': '0 1px 3px rgba(25,51,68,0.07)',
      },
      transitionTimingFunction: {
        apple: 'cubic-bezier(0.25, 0.1, 0.25, 1)',
      },
      transitionDuration: {
        apple: '200ms',
      },
      keyframes: {
        'fade-rise': {
          '0%': { opacity: '0', transform: 'translateY(4px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        'fade-in': {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        shimmer: {
          '0%': { backgroundPosition: '-400px 0' },
          '100%': { backgroundPosition: '400px 0' },
        },
      },
      animation: {
        'fade-rise': 'fade-rise 200ms cubic-bezier(0.25,0.1,0.25,1)',
        'fade-in': 'fade-in 200ms cubic-bezier(0.25,0.1,0.25,1)',
      },
    },
  },
  plugins: [],
};

export default config;
