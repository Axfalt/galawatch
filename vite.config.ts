import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // the API (scripts/dev-api.mjs) during `npm run dev`; in production CloudFront sends /api/* to the Lambda
  server: { proxy: { '/api': 'http://localhost:8787' } },
  test: { environment: 'node' },
});
