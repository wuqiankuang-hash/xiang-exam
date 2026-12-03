import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { Readable, pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';
import grader from './grader.mjs';

const docs = resolve(fileURLToPath(new URL('../docs', import.meta.url)));
const port = Number(process.env.PORT || 8787);
const koyebOrigin = process.env.KOYEB_PUBLIC_DOMAIN && `https://${process.env.KOYEB_PUBLIC_DOMAIN}`;
const hostedOrigin = koyebOrigin || process.env.RENDER_EXTERNAL_URL;
const origin = new URL(process.env.PREVIEW_ORIGIN || hostedOrigin || `http://127.0.0.1:${port}`).origin;
const password = process.env.PREVIEW_PASSWORD;
const apiKey = process.env.NVIDIA_API_KEY;
if (!password || !apiKey) throw new Error('Set PREVIEW_PASSWORD and NVIDIA_API_KEY in the service environment');

const catalog = JSON.parse(readFileSync(resolve(docs, 'papers/catalog.json')));
const papers = new Map(catalog.papers.filter(entry => entry.essayCount > 0).map(entry => {
  const path = resolve(docs, entry.path);
  if (!path.startsWith(resolve(docs, 'papers') + sep)) throw new Error('Invalid published paper path');
  const bytes = readFileSync(path);
  if (entry.sha256 && createHash('sha256').update(bytes).digest('hex') !== entry.sha256) throw new Error(`Paper checksum mismatch: ${entry.id}`);
  const paper = JSON.parse(bytes);
  if (paper.id !== entry.id || paper.essay?.tasks?.length !== entry.essayCount) {
    throw new Error(`Invalid published essay paper: ${entry.id}`);
  }
  return [`${entry.id}:${entry.gradeVersion || entry.version}`, paper.essay];
}));

const cookieName = 'xiang_preview';
const cookie = createHmac('sha256', password).update(`xiang-exam-preview:${origin}`).digest('hex');
const expectedAuth = `Basic ${Buffer.from(`xiang:${password}`).toString('base64')}`;
function equals(value, expected) {
  const digest = input => createHash('sha256').update(input || '').digest();
  return timingSafeEqual(digest(value), digest(expected));
}

let calls = [];
function allowRequest() {
  const now = Date.now();
  calls = calls.filter(time => now - time < 60_000);
  if (calls.length >= 8) return false;
  calls.push(now);
  return true;
}

async function complete(options) {
  const response = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({model:'z-ai/glm-5.3-flash', reasoning_effort:'low', chat_template_kwargs:{clear_thinking:true}, ...options}),
    signal: AbortSignal.timeout(60_000)
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw Object.assign(new Error('NVIDIA request failed'), {status: response.status});
  }
  return response.json();
}

const grading = {origin, complete, allowRequest, findPaper: (id, version) => papers.get(`${id}:${version}`)};
const types = {'.css':'text/css', '.html':'text/html', '.js':'text/javascript', '.json':'application/json', '.pdf':'application/pdf',
  '.svg':'image/svg+xml', '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.webmanifest':'application/manifest+json'};

function json(res, status, data) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store'});
  res.end(JSON.stringify(data));
}

const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  try {
    const url = new URL(req.url, origin);
    if (url.pathname === '/health' && req.method === 'GET') return json(res, 200, {status:'ok'});
    const authCookie = req.headers.cookie?.split(/;\s*/).find(value => value.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
    if (!equals(authCookie, cookie)) {
      if (!equals(req.headers.authorization, expectedAuth)) {
        res.setHeader('WWW-Authenticate', 'Basic realm="Xiang Exam Preview", charset="UTF-8"');
        return json(res, 401, {error:'authentication_required'});
      }
      const secure = origin.startsWith('https:') ? '; Secure' : '';
      res.setHeader('Set-Cookie', `${cookieName}=${cookie}; Path=/; HttpOnly; SameSite=Strict${secure}`);
    }

    if (['/api/grade', '/api/recognize'].includes(url.pathname)) {
      const validOrigin = req.headers.origin === origin;
      if (!validOrigin) return json(res, 403, {error:'origin_not_allowed'});
      if (req.method !== 'POST') return json(res, 405, {error:'method_not_allowed'});
      const request = new Request(new URL(url.pathname.slice(4), origin), {
        method: 'POST', headers: req.headers, body: Readable.toWeb(req), duplex: 'half'
      });
      const result = await grader.fetch(request, grading);
      return json(res, result.status, await result.json());
    }

    if (!['GET', 'HEAD'].includes(req.method)) return json(res, 405, {error:'method_not_allowed'});
    if (url.pathname === '/graders.json') return json(res, 200, {endpoint:'./api/grade'});
    const path = resolve(docs, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if (!path.startsWith(docs + sep)) return json(res, 404, {error:'not_found'});
    const file = await stat(path).catch(() => null);
    if (!file?.isFile()) return json(res, 404, {error:'not_found'});
    res.writeHead(200, {'Content-Type':types[extname(path)] || 'application/octet-stream',
      'Content-Length':file.size, 'Cache-Control':'private, no-cache'});
    if (req.method === 'HEAD') return res.end();
    pipeline(createReadStream(path), res, () => {});
  } catch {
    if (!res.headersSent) json(res, 500, {error:'preview_unavailable'});
    else res.destroy();
  }
});
server.requestTimeout = 30_000;
server.listen(port, hostedOrigin ? '0.0.0.0' : '127.0.0.1');
