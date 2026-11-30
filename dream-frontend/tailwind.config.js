/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{vue,js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['-apple-system', 'BlinkMacSystemFont', 'PingFang SC', 'Inter', 'Segoe UI', 'Roboto', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Monaco', 'Consolas', 'monospace'],
      },
      colors: {
        brand: {
          50: '#eef2ff',
          100: '#e0e7ff',
          500: '#6366f1',
          600: '#4f46e5',
          700: '#4338ca',
          900: '#1e1b4b',
        },
        calendar: {
          orange: '#f97316',
          yellow: '#eab308',
          blue: '#3b82f6',
          purple: '#a855f7',
          gray: '#9ca3af',
          green: '#22c55e',
          red: '#ef4444',
          teal: '#0d9488',
        },
        workspace: {
          admin: '#0f172a',
          monitor: '#1e1b4b',
          parent: '#f8fafc',
          teacher: '#f1f5f9',
        },
      },
    },
  },
  plugins: [],
};
