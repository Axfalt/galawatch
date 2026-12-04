// The API on http://localhost:8787 with an in-memory store, for `npm run dev` (Vite proxies /api here).
//   MYHORDES_APPKEY=… npm run dev:api
// Register http://localhost:5173/api/login as the MyHordes app's dev URL, or paste your key in the login box.
import { createServer } from 'node:http';
import { createHandler } from '../api/handler.mjs';
import { createMemoryStore } from '../api/store.mjs';

const port = Number(process.env.PORT ?? 8787);
const appkey = process.env.MYHORDES_APPKEY ?? '';
if (!appkey) console.warn('MYHORDES_APPKEY is not set: logins will fail.');

const handler = createHandler({
  store: createMemoryStore(),
  appkey: async () => appkey,
  myhordes: process.env.MYHORDES_URL,
  origins: ['http://localhost:5173', 'http://127.0.0.1:5173'],
});

createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const url = new URL(req.url ?? '/', 'http://localhost');
  const headers = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : v ?? '']));
  const out = await handler({
    rawPath: url.pathname,
    rawQueryString: url.search.slice(1),
    headers,
    cookies: String(req.headers.cookie ?? '').split(';').map((s) => s.trim()).filter(Boolean),
    requestContext: { http: { method: req.method ?? 'GET' } },
    body: Buffer.concat(chunks).toString('base64'),
    isBase64Encoded: true,
  });
  // localhost is http: drop Secure so the browser keeps the cookie everywhere
  const cookies = (out.cookies ?? []).map((c) => c.replace('; Secure', ''));
  res.writeHead(out.statusCode, { ...out.headers, ...(cookies.length ? { 'set-cookie': cookies } : {}) });
  res.end(out.body ?? '');
}).listen(port, () => console.log(`GalaWatch API on http://localhost:${port}`));
