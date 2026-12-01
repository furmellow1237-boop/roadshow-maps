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
  if (typeof title !== 'string' || !title.trim() || title.length > 300) throw new Error('Enter a tour title of 1-300 characters.');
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
const MODERN_VERSION = '2026-07-28';
const LEGACY_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const serverInfo = { name: 'Roadshow Maps', version: '1.2.0' };
const serverMeta = { 'io.modelcontextprotocol/serverInfo': serverInfo };
const noAuth = [{ type: 'noauth' }];
const destination = { type: 'object', required: ['venue', 'address'], properties: {
  venue: { type: 'string' }, address: { type: 'string' }, date: { type: 'string' },
  latitude: { type: 'number', minimum: -90, maximum: 90 }, longitude: { type: 'number', minimum: -180, maximum: 180 },
  travelMode: { type: 'string', enum: ['drive', 'flight'], description: 'Travel from previous stop. Flight requires airportCode on both stops.' }, airportCode: { type: 'string' }
}, additionalProperties: false };
const destinations = { type: 'array', minItems: 2, maxItems: 1000, items: destination };
const widgetUri = 'ui://roadshow/map-v2.html';
const routeOutputSchema = { type: 'object', required: ['id', 'title', 'destinations', 'segments', 'totalDistanceMiles', 'totalDurationMinutes', 'totalFlightMiles', 'shareUrl'], properties: {
  id: { type: 'string' }, title: { type: 'string' }, destinations: { type: 'array' }, segments: { type: 'array' },
  totalDistanceMiles: { type: 'number' }, totalDurationMinutes: { type: 'number' }, totalFlightMiles: { type: 'number' },
  shareUrl: { type: 'string' }, createdAt: { type: 'string' }, updatedAt: { type: 'string' }
}, additionalProperties: true };
const appMeta = {
  securitySchemes: noAuth,
  ui: { resourceUri: widgetUri },
  'openai/outputTemplate': widgetUri,
  'openai/toolInvocation/invoking': 'Building the tour map',
  'openai/toolInvocation/invoked': 'Tour map ready'
};
const tools = [
  { name: 'create_tour_route', title: 'Create tour route', description: 'Create an ordered concert tour with road routing and optional airport flight legs. Coordinates bypass geocoding. Stop order is preserved.', inputSchema: { type: 'object', required: ['title', 'destinations'], properties: { title: { type: 'string', minLength: 1, maxLength: 300 }, destinations }, additionalProperties: false }, outputSchema: routeOutputSchema, securitySchemes: noAuth, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true }, _meta: appMeta },
  { name: 'update_tour_route', title: 'Update tour route', description: 'Update an existing tour title or replace its destinations in their exact supplied order.', inputSchema: { type: 'object', required: ['routeId'], properties: { routeId: { type: 'string', minLength: 1 }, title: { type: 'string', minLength: 1, maxLength: 300 }, destinations }, additionalProperties: false }, outputSchema: routeOutputSchema, securitySchemes: noAuth, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true }, _meta: appMeta },
  { name: 'show_tour_route', title: 'Show tour route', description: 'Display a saved concert tour map and its driving and flight totals.', inputSchema: { type: 'object', required: ['routeId'], properties: { routeId: { type: 'string', minLength: 1 } }, additionalProperties: false }, outputSchema: routeOutputSchema, securitySchemes: noAuth, annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, _meta: appMeta }
];
async function mapScript() {
  const src = await readFile(resolve(root, 'src/map-ui.ts'), 'utf8');
  return stripTypeScriptTypes(src, { mode: 'strip' }).replace(/import L from ["']leaflet["'];?/, 'const L = window.L;');
}
async function widgetHTML() {
  const css = (await readFile(resolve(root, 'src/map-ui.css'), 'utf8')).replace(/@import[^;]+;/g, '');
  return `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"><style>${css}</style></head><body><div id="app">Loading tour.</div><script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script><script type="module">${(await mapScript()).replace('export function renderTourMap', 'function renderTourMap')}
  const root=document.getElementById('app');
  function show(data){const r=data?.structuredContent??data?.result?.structuredContent??data;if(r?.destinations)renderTourMap(root,r,{embedded:true});}
  window.addEventListener('message',e=>{if(e.source!==parent)return;const m=e.data;if(m?.method==='ui/notifications/tool-result')show(m.params);if(m?.id===1)parent.postMessage({jsonrpc:'2.0',method:'ui/notifications/initialized'},'*');});
  parent.postMessage({jsonrpc:'2.0',id:1,method:'ui/initialize',params:{appInfo:{name:'Roadshow Maps',version:'1.2.0'},appCapabilities:{},protocolVersion:'2026-01-26'}},'*');
  if(window.openai?.toolOutput)show(window.openai.toolOutput);
  window.addEventListener('openai:set_globals',e=>show(e.detail?.globals?.toolOutput));
  </script></body></html>`;
}
function resultFor(value, modern, cache) {
  if (!modern) return value;
  const result = { ...value, resultType: 'complete', _meta: { ...(value._meta || {}), ...serverMeta } };
  if (cache) Object.assign(result, { ttlMs: cache.ttlMs, cacheScope: cache.cacheScope });
  return result;
}
function rpcError(id, code, message, data) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message, ...(data === undefined ? {} : { data }) } };
}
async function rpc(message, { modern = false } = {}) {
  if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') return rpcError(message?.id, -32600, 'Invalid request.');
  if (message.id === undefined) return null;
  const args = message.params?.arguments || {};
  try {
    let result;
    switch (message.method) {
      case 'server/discover':
        result = resultFor({
          supportedVersions: [MODERN_VERSION],
          capabilities: { tools: {}, resources: {} },
          instructions: 'Create, update, and display ordered concert tour maps with driving routes and optional airport flight legs.'
        }, true, { ttlMs: 300000, cacheScope: 'public' });
        break;
      case 'initialize': {
        if (modern) return rpcError(message.id, -32601, 'Method not found.');
        const requested = message.params?.protocolVersion;
        const protocolVersion = LEGACY_VERSIONS.includes(requested) ? requested : LEGACY_VERSIONS[0];
        result = { protocolVersion, capabilities: { tools: {}, resources: {} }, serverInfo, instructions: 'Create, update, and display ordered concert tour maps.' };
        break;
      }
      case 'ping':
        if (modern) return rpcError(message.id, -32601, 'Method not found.');
        result = {};
        break;
      case 'tools/list':
        result = resultFor({ tools }, modern, { ttlMs: 300000, cacheScope: 'public' });
        break;
      case 'resources/list':
        result = resultFor({ resources: [{ uri: widgetUri, name: 'Roadshow Maps interactive tour map', title: 'Roadshow Maps', description: 'Interactive Leaflet tour map with ordered stops, driving routes, flight legs, and mileage totals.', mimeType: 'text/html;profile=mcp-app' }] }, modern, { ttlMs: 300000, cacheScope: 'public' });
        break;
      case 'resources/read':
        if (message.params?.uri !== widgetUri) return rpcError(message.id, -32602, 'Unknown resource.');
        result = resultFor({ contents: [{
          uri: widgetUri,
          mimeType: 'text/html;profile=mcp-app',
          text: await widgetHTML(),
          _meta: {
            ui: { prefersBorder: true, csp: { resourceDomains: ['https://unpkg.com', 'https://tile.openstreetmap.org'], connectDomains: ['https://tile.openstreetmap.org'] } },
            'openai/widgetDescription': 'Interactive ordered tour map with road and flight legs.',
            'openai/widgetPrefersBorder': true,
            'openai/widgetCSP': { resource_domains: ['https://unpkg.com', 'https://tile.openstreetmap.org'], connect_domains: ['https://tile.openstreetmap.org'] }
          }
        }] }, modern, { ttlMs: 86400000, cacheScope: 'public' });
        break;
      case 'tools/call': {
        const toolName = message.params?.name;
        if (!tools.some(tool => tool.name === toolName)) return rpcError(message.id, -32602, 'Unknown tool.');
        try {
          let route;
          if (toolName === 'create_tour_route') route = await saveRoute(args);
          else if (toolName === 'update_tour_route') route = await saveRoute(args, args.routeId || 'missing');
          else route = await getRoute(args.routeId);
          result = resultFor({
            content: [{ type: 'text', text: `${route.title}: ${route.destinations.length} stops, ${route.totalDistanceMiles.toFixed(1)} driving miles, ${(route.totalFlightMiles || 0).toFixed(1)} flight miles. ${route.shareUrl}` }],
            structuredContent: route,
            isError: false
          }, modern);
        } catch (e) {
          result = resultFor({ isError: true, content: [{ type: 'text', text: e.message }] }, modern);
        }
        break;
      }
      default:
        return rpcError(message.id, -32601, 'Method not found.');
    }
    return { jsonrpc: '2.0', id: message.id, result };
  } catch (e) {
    return rpcError(message.id, -32603, e.message || 'Internal error.');
  }
}
async function readJSON(req) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > 10 * 1024 * 1024) throw new Error('Request exceeds 10 MB.'); chunks.push(c); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new Error('Invalid JSON.'); }
}
function originAllowed(origin) {
  if (!origin || origin === base() || origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`) return true;
  try {
    const url = new URL(origin);
    if (url.protocol !== 'https:') return false;
    return ['chatgpt.com', 'openai.com', 'oaiusercontent.com'].some(domain => url.hostname === domain || url.hostname.endsWith(`.${domain}`));
  } catch { return false; }
}
function modernRequest(message, headers) {
  const bodyVersion = message?.params?._meta?.['io.modelcontextprotocol/protocolVersion'];
  return message?.method === 'server/discover' || bodyVersion !== undefined || headers['mcp-protocol-version'] === MODERN_VERSION;
}
function validateModernRequest(message, headers) {
  const meta = message?.params?._meta;
  const bodyVersion = meta?.['io.modelcontextprotocol/protocolVersion'];
  if (bodyVersion !== MODERN_VERSION) return rpcError(message?.id, -32022, `Unsupported protocol version '${bodyVersion ?? 'missing'}'.`, { supportedVersions: [MODERN_VERSION] });
  if (!meta || typeof meta['io.modelcontextprotocol/clientCapabilities'] !== 'object') return rpcError(message?.id, -32602, 'Modern MCP requests must declare client capabilities in params._meta.');
  if (headers['mcp-protocol-version'] !== bodyVersion) return rpcError(message?.id, -32020, 'MCP-Protocol-Version header does not match the request body.');
  if (headers['mcp-method'] !== message.method) return rpcError(message?.id, -32020, 'Mcp-Method header does not match the request body.');
  const expectedName = message.method === 'tools/call' ? message.params?.name : message.method === 'resources/read' ? message.params?.uri : undefined;
  if (expectedName !== undefined && headers['mcp-name'] !== expectedName) return rpcError(message?.id, -32020, 'Mcp-Name header does not match the request body.');
  return null;
}
export const server = createServer(async (req, res) => {
  const origin = req.headers.origin;
  const cors = origin && originAllowed(origin) ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {};
  const send = (status, body, type = 'application/json; charset=utf-8', extraHeaders = {}) => {
    res.writeHead(status, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', ...cors, ...extraHeaders });
    if (body === undefined || body === null) res.end();
    else res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
  };
  try {
    const url = new URL(req.url, base());
    if (!originAllowed(origin)) return send(403, { error: 'Origin not allowed.' });
    if (req.method === 'OPTIONS' && url.pathname === '/mcp') return send(204, null, 'text/plain; charset=utf-8', {
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Accept, MCP-Protocol-Version, Mcp-Method, Mcp-Name, Mcp-Session-Id',
      'Access-Control-Expose-Headers': 'MCP-Protocol-Version'
    });
    if (req.method === 'GET' && url.pathname === '/health') return send(200, { ok: true, service: 'roadshow-maps', mode: process.env.RENDER_EXTERNAL_URL || process.env.PUBLIC_BASE_URL ? 'hosted' : 'local', port });
    if (req.method === 'GET' && url.pathname === '/api/routes') return send(200, Object.values(await allRoutes()).map(r => ({ id: r.id, title: r.title, stops: r.destinations.length, updatedAt: r.updatedAt })));
    if (req.method === 'POST' && url.pathname === '/api/routes') return send(201, await saveRoute(await readJSON(req)));
    const match = url.pathname.match(/^\/api\/routes\/([a-f0-9-]+)$/);
    if (match && req.method === 'GET') { try { return send(200, await getRoute(match[1])); } catch (e) { return send(404, { error: e.message }); } }
    if (match && req.method === 'PUT') return send(200, await saveRoute(await readJSON(req), match[1]));
    if (url.pathname === '/mcp') {
      if (req.method !== 'POST') return send(405, { error: 'Use an MCP client to POST JSON-RPC to this endpoint.' }, 'application/json; charset=utf-8', { Allow: 'POST, OPTIONS' });
      const started = Date.now();
      const message = await readJSON(req);
      const modern = modernRequest(message, req.headers);
      const protocolError = modern ? validateModernRequest(message, req.headers) : null;
      if (protocolError) {
        console.warn(JSON.stringify({ event: 'mcp_request', method: message?.method, name: message?.params?.name || message?.params?.uri, modern, status: 400, durationMs: Date.now() - started, errorCode: protocolError.error.code }));
        return send(400, protocolError, 'application/json; charset=utf-8', modern ? { 'MCP-Protocol-Version': MODERN_VERSION } : {});
      }
      const result = await rpc(message, { modern });
      const status = result ? 200 : 202;
      console.log(JSON.stringify({ event: 'mcp_request', method: message.method, name: message.params?.name || message.params?.uri, modern, status, durationMs: Date.now() - started }));
      return result ? send(status, result, 'application/json; charset=utf-8', modern ? { 'MCP-Protocol-Version': MODERN_VERSION } : {}) : send(status, null, 'text/plain; charset=utf-8', modern ? { 'MCP-Protocol-Version': MODERN_VERSION } : {});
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


