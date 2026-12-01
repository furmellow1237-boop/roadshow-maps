import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { stripTypeScriptTypes } from 'node:module';

const root = dirname(fileURLToPath(import.meta.url));
// Load optional .env without a package installation.
try { process.loadEnvFile(resolve(root, '.env')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
const { calculateRoute } = await import('./src/routing.ts');
const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || '127.0.0.1';
const dataFile = resolve(process.env.DATA_DIR || resolve(root, 'data'), 'routes.json');
let writes = Promise.resolve();
const base = () => (process.env.PUBLIC_BASE_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${port}`).replace(/\/$/, '');
async function allRoutes() {
  try { return JSON.parse(await readFile(dataFile, 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return {}; throw new Error('Saved tours could not be read.'); }
}
async function getRoute(id) {
  const route = (await allRoutes())[id];
  if (!route) throw new Error('Tour not found.');
  return { ...route, shareUrl: `${base()}/r/${id}` };
}
async function saveRoute(args, id) {
  if (!args || typeof args !== 'object') throw new Error('Supply a tour object.');
  const previous = id ? await getRoute(id) : null;
  const title = args.title ?? previous?.title;
  if (typeof title !== 'string' || !title.trim() || title.length > 300) throw new Error('Enter a tour title of 1–300 characters.');
  const calculated = args.destinations ? await calculateRoute(args.destinations) : previous;
  if (!calculated) throw new Error('Add at least two stops.');
  const now = new Date().toISOString();
  const routeId = previous?.id || randomUUID();
  const route = { ...calculated, id: routeId, title: title.trim(), createdAt: previous?.createdAt || now, updatedAt: now, shareUrl: `${base()}/r/${routeId}` };
  const work = writes.then(async () => {
    const routes = await allRoutes(); routes[routeId] = route;
    await mkdir(dirname(dataFile), { recursive: true });
    const temp = `${dataFile}.${process.pid}.tmp`;
    await writeFile(temp, JSON.stringify(routes), 'utf8'); await rename(temp, dataFile);
  });
  writes = work.catch(() => {}); await work;
  return route;
}
const destination = { type: 'object', required: ['venue', 'address'], properties: {
  venue: { type: 'string' }, address: { type: 'string' }, date: { type: 'string' },
  latitude: { type: 'number', minimum: -90, maximum: 90 }, longitude: { type: 'number', minimum: -180, maximum: 180 },
  travelMode: { type: 'string', enum: ['drive', 'flight'], description: 'Travel from previous stop. Flight requires airportCode on both stops.' }, airportCode: { type: 'string' }
} };
const destinations = { type: 'array', minItems: 2, maxItems: 1000, items: destination };
const widgetUri = 'ui://roadshow/map.html';
const tools = [
  { name: 'create_tour_route', description: 'Create an ordered concert tour with road routing and optional airport flight legs. Coordinates bypass geocoding. Stop order is preserved.', inputSchema: { type: 'object', required: ['title', 'destinations'], properties: { title: { type: 'string' }, destinations } } },
  { name: 'update_tour_route', description: 'Update an existing tour title or replace its destinations in their exact supplied order.', inputSchema: { type: 'object', required: ['routeId'], properties: { routeId: { type: 'string' }, title: { type: 'string' }, destinations } } },
  { name: 'show_tour_route', description: 'Display a saved concert tour map and its driving and flight totals.', inputSchema: { type: 'object', required: ['routeId'], properties: { routeId: { type: 'string' } } }, annotations: { readOnlyHint: true }, _meta: { ui: { resourceUri: widgetUri }, 'openai/outputTemplate': widgetUri } }
];
async function mapScript() {
  const src = await readFile(resolve(root, 'src/map-ui.ts'), 'utf8');
  return stripTypeScriptTypes(src, { mode: 'strip' }).replace(/import L from ["']leaflet["'];?/, 'const L = window.L;');
}
async function widgetHTML() {
  const css = (await readFile(resolve(root, 'src/map-ui.css'), 'utf8')).replace(/@import[^;]+;/g, '');
  return `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"><style>${css}</style></head><body><div id="app">Loading tour…</div><script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script><script type="module">${(await mapScript()).replace('export function renderTourMap', 'function renderTourMap')}
  const root=document.getElementById('app');
  function show(data){const r=data?.structuredContent??data?.result?.structuredContent??data;if(r?.destinations)renderTourMap(root,r,{embedded:true});}
  window.addEventListener('message',e=>{if(e.source!==parent)return;const m=e.data;if(m?.method==='ui/notifications/tool-result')show(m.params);if(m?.id===1)parent.postMessage({jsonrpc:'2.0',method:'ui/notifications/initialized'},'*');});
  parent.postMessage({jsonrpc:'2.0',id:1,method:'ui/initialize',params:{appInfo:{name:'Roadshow Maps',version:'1.1.0'},appCapabilities:{},protocolVersion:'2026-01-26'}},'*');
  if(window.openai?.toolOutput)show(window.openai.toolOutput);
  window.addEventListener('openai:set_globals',e=>show(e.detail?.globals?.toolOutput));
  </script></body></html>`;
}
async function rpc(message) {
  if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') return { jsonrpc: '2.0', id: message?.id ?? null, error: { code: -32600, message: 'Invalid request.' } };
  if (message.id === undefined) return null;
  let result;
  const args = message.params?.arguments || {};
  switch (message.method) {
    case 'server/discover': result = { supportedVersions: ['2026-07-28', '2025-03-26'], capabilities: { tools: {}, resources: {} } }; break;
    case 'initialize': result = { protocolVersion: message.params?.protocolVersion || '2025-03-26', capabilities: { tools: {}, resources: {} }, serverInfo: { name: 'Roadshow Maps', version: '1.1.0' } }; break;
    case 'ping': result = {}; break;
    case 'tools/list': result = { tools }; break;
    case 'resources/list': result = { resources: [{ uri: widgetUri, name: 'Tour map', mimeType: 'text/html;profile=mcp-app' }] }; break;
    case 'resources/read':
      if (message.params?.uri !== widgetUri) throw new Error('Unknown resource.');
      result = { contents: [{ uri: widgetUri, mimeType: 'text/html;profile=mcp-app', text: await widgetHTML(), _meta: { ui: { csp: { resourceDomains: ['https://unpkg.com', 'https://tile.openstreetmap.org'], connectDomains: ['https://tile.openstreetmap.org'] } } } }] }; break;
    case 'tools/call':
      try {
        let route;
        if (message.params?.name === 'create_tour_route') route = await saveRoute(args);
        else if (message.params?.name === 'update_tour_route') route = await saveRoute(args, args.routeId || 'missing');
        else if (message.params?.name === 'show_tour_route') route = await getRoute(args.routeId);
        else throw new Error('Unknown tool.');
        result = { content: [{ type: 'text', text: `${route.title}: ${route.destinations.length} stops, ${route.totalDistanceMiles.toFixed(1)} driving miles, ${(route.totalFlightMiles || 0).toFixed(1)} flight miles. ${route.shareUrl}` }], structuredContent: route };
      } catch (e) { result = { isError: true, content: [{ type: 'text', text: e.message }] }; }
      break;
    default: return { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found.' } };
  }
  return { jsonrpc: '2.0', id: message.id, result };
}
async function readJSON(req) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > 10 * 1024 * 1024) throw new Error('Request exceeds 10 MB.'); chunks.push(c); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new Error('Invalid JSON.'); }
}
export const server = createServer(async (req, res) => {
  const send = (status, body, type = 'application/json; charset=utf-8') => {
    res.writeHead(status, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
    res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
  };
  try {
    const url = new URL(req.url, base());
    if (req.headers.origin && req.headers.origin !== base() && req.headers.origin !== `http://127.0.0.1:${port}`) return send(403, { error: 'Origin not allowed.' });
    if (req.method === 'GET' && url.pathname === '/health') return send(200, { ok: true, service: 'roadshow-maps', mode: process.env.RENDER_EXTERNAL_URL || process.env.PUBLIC_BASE_URL ? 'hosted' : 'local', port });
    if (req.method === 'GET' && url.pathname === '/api/routes') return send(200, Object.values(await allRoutes()).map(r => ({ id: r.id, title: r.title, stops: r.destinations.length, updatedAt: r.updatedAt })));
    if (req.method === 'POST' && url.pathname === '/api/routes') return send(201, await saveRoute(await readJSON(req)));
    const match = url.pathname.match(/^\/api\/routes\/([a-f0-9-]+)$/);
    if (match && req.method === 'GET') { try { return send(200, await getRoute(match[1])); } catch (e) { return send(404, { error: e.message }); } }
    if (match && req.method === 'PUT') return send(200, await saveRoute(await readJSON(req), match[1]));
    if (url.pathname === '/mcp') {
      if (req.method !== 'POST') return send(405, { error: 'Use an MCP client to POST JSON-RPC to this endpoint.' });
      const message = await readJSON(req); const result = await rpc(message);
      return result ? send(200, result) : send(202, '');
    }
    if (req.method !== 'GET') return send(405, { error: 'Method not allowed.' });
    if (url.pathname === '/map-ui.js') return send(200, await mapScript(), 'text/javascript; charset=utf-8');
    const files = { '/app.js': 'local/app.js', '/app.css': 'local/app.css', '/map-ui.css': 'src/map-ui.css' };
    if (files[url.pathname]) {
      let content = await readFile(resolve(root, files[url.pathname]), 'utf8');
      if (url.pathname === '/map-ui.css') content = content.replace(/@import[^;]+;/g, '');
      return send(200, content, url.pathname.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8');
    }
    if (url.pathname === '/' || /^\/r\/[a-f0-9-]+$/.test(url.pathname)) return send(200, await readFile(resolve(root, 'local/index.html'), 'utf8'), 'text/html; charset=utf-8');
    return send(404, { error: 'Not found.' });
  } catch (e) { console.error(e.message); if (!res.headersSent) send(400, { error: e.message || 'Request failed.' }); }
});
server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `Port ${port} is already in use. Open http://localhost:${port} or set another PORT.` : e.message); process.exitCode = 1; });
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) server.listen(port, host, () => console.log(`Roadshow Maps ready: http://localhost:${port}\nMCP: http://localhost:${port}/mcp\nSaved tours: ${dataFile}\nPress Ctrl+C to stop.`));
