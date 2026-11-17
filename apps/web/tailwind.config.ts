import type { Config } from 'tailwindcss';

/**
 * I-LEARN design tokens — "Lucerne" (clean white + black, Apple-inspired).
 * Contract: docs/agents/DESIGN-SYSTEM.md. Extend here only via the orchestrator.
 */
const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: { DEFAULT: '#1d1d1f', 2: '#6e6e73', 3: '#86868b' },
        surface: '#f5f5f7',
        hairline: 'rgba(0,0,0,0.08)',
        accent: { DEFAULT: '#0071e3', hover: '#0077ed', subtle: 'rgba(0,113,227,0.08)' },
        success: '#1a7f37',
        warning: '#b25000',
        danger: { DEFAULT: '#e30000', subtle: 'rgba(227,0,0,0.06)' },
      },
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          'SF Pro Display',
          'SF Pro Text',
          'Helvetica Neue',
          'Segoe UI',
          'Roboto',
          'Arial',
          'sans-serif',
        ],
      },
      borderRadius: {
        apple: '10px',
        'apple-lg': '12px',
      },
      boxShadow: {
        apple: '0 4px 24px rgba(0,0,0,0.06)',
        'apple-lg': '0 12px 40px rgba(0,0,0,0.10)',
        'apple-sm': '0 1px 4px rgba(0,0,0,0.06)',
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
