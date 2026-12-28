import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const hubUrl = process.env.HUB_URL;

export default defineConfig({
  plugins: [react()],
  // The hub's content policy refuses data: URLs, so fonts and images stay files.
  build: { assetsInlineLimit: 0 },
  server: hubUrl ? { proxy: { '/api': { target: hubUrl, ws: true } } } : {},
});
