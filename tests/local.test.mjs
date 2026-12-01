import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Readable } from 'node:stream';

const temp = await mkdtemp(resolve(import.meta.dirname, '.test-data-'));
process.env.DATA_DIR = temp;
const { calculateRoute } = await import('../src/routing.ts');
const { server } = await import('../local-server.mjs');
const originalFetch = globalThis.fetch;
const stop = (i, extra = {}) => ({ venue:`Stop ${i}`, address:`Address ${i}`, latitude:40 + i/10000, longitude:-85 + i/10000, ...extra });
const modernMeta = { 'io.modelcontextprotocol/protocolVersion':'2026-07-28', 'io.modelcontextprotocol/clientInfo':{name:'roadshow-test',version:'1.0.0'}, 'io.modelcontextprotocol/clientCapabilities':{} };
const modernMessage = (id, method, params={}) => ({jsonrpc:'2.0',id,method,params:{...params,_meta:modernMeta}});
const modernHeaders = (method, name) => ({'mcp-protocol-version':'2026-07-28','mcp-method':method,...(name===undefined?{}:{'mcp-name':name})});
const invoke = async (method, path, data, headers={}) => {
  const req = Readable.from(data === undefined ? [] : [Buffer.from(JSON.stringify(data))]);
  Object.assign(req, { method, url:path, headers });
  let status, type, body, responseHeaders;
  const res = { headersSent:false, writeHead(s,h){status=s;type=h['Content-Type'];responseHeaders=h;this.headersSent=true;}, end(v){body=v;} };
  await server.listeners('request')[0](req,res);
  return { status, headers:responseHeaders, body:type?.startsWith('application/json') && body ? JSON.parse(body) : body };
};

test('250 stops preserve exact order with overlapping 100-point OSRM batches', async () => {
  const batches = [];
  globalThis.fetch = async url => {
    const coordinates = String(url).split('/driving/')[1].split('?')[0].split(';').map(s=>s.split(',').map(Number));
    batches.push(coordinates);
    return Response.json({ code:'Ok',routes:[{ geometry:{coordinates},legs:coordinates.slice(1).map(()=>({distance:1000,duration:60})) }] });
  };
  const inputs = Array.from({length:250}, (_,i)=>stop(i));
  const result = await calculateRoute(inputs);
  assert.deepEqual(result.destinations.map(s=>s.venue), inputs.map(s=>s.venue));
  assert.deepEqual(batches.map(b=>b.length),[100,100,52]);
  assert.deepEqual(batches[0].at(-1),batches[1][0]);
  assert.deepEqual(batches[1].at(-1),batches[2][0]);
  assert.equal(result.totalDurationMinutes,249);
  assert.ok(Math.abs(result.totalDistanceMiles-249000*0.000621371192)<1e-8);
  assert.equal(result.destinations[249].legFromPrevious.cumulativeMiles,result.totalDistanceMiles);
});
test('flight and driving totals are separate and mixed legs retain their order', async () => {
  const result = await calculateRoute([stop(0,{airportCode:'AAA'}),stop(1,{airportCode:'BBB',travelMode:'flight'}),stop(2)]);
  assert.deepEqual(result.segments.map(s=>s.mode),['flight','drive']);
  assert.ok(result.totalFlightMiles>0);
  assert.equal(result.totalDurationMinutes,1);
  assert.equal(result.destinations[1].legFromPrevious.durationMinutes,0);
  assert.equal(result.destinations[1].legFromPrevious.mode,'flight');
  assert.equal(result.destinations[2].legFromPrevious.cumulativeMiles,result.totalFlightMiles+result.totalDistanceMiles);
});
test('flights require two airports; invalid coordinates fail before any request',async()=>{
  await assert.rejects(calculateRoute([stop(0),stop(1,{travelMode:'flight',airportCode:'BBB'})]),/airport codes/);
  await assert.rejects(calculateRoute([stop(0),stop(1,{latitude:100})]),/invalid coordinates/);
});
test('incomplete upstream route data is rejected, never silently shown as a full route',async()=>{
  globalThis.fetch=async()=>Response.json({code:'Ok',routes:[{geometry:{coordinates:[[0,0]]},legs:[]}]});
  await assert.rejects(calculateRoute([stop(0),stop(1)]),/incomplete route data/);
});
test('API and MCP create, display, update and persist flight tours without network',async()=>{
  globalThis.fetch=async()=>{throw new Error('Unexpected external request');};
  const args={title:'Flight test',destinations:[stop(0,{airportCode:'AAA'}),stop(1,{airportCode:'BBB',travelMode:'flight'})]};
  const created=await invoke('POST','/api/routes',args);
  assert.equal(created.status,201);
  const id=created.body.id;
  assert.equal((await invoke('GET',`/api/routes/${id}`)).body.title,'Flight test');
  assert.equal((await invoke('PUT',`/api/routes/${id}`,{title:'Updated'})).body.title,'Updated');
  const shown=await invoke('POST','/mcp',{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'show_tour_route',arguments:{routeId:id}}});
  assert.equal(shown.body.result.structuredContent.id,id);
  const list=await invoke('POST','/mcp',{jsonrpc:'2.0',id:2,method:'tools/list'});
  assert.equal(list.body.result.tools.length,3);
  assert.equal((await invoke('GET','/api/routes')).body.length,1);
  assert.equal((await invoke('GET','/api/routes/does-not-exist')).status,404);
  assert.equal((await invoke('POST','/api/routes',{}, {origin:'https://other.example'})).status,403);
});
test('editor, map module, and MCP widget are served with their real source',async()=>{
  const page=await invoke('GET','/');assert.equal(page.status,200);assert.match(page.body,/\/app.js/);
  const module=await invoke('GET','/map-ui.js');assert.equal(module.status,200);assert.match(module.body,/const L = window.L/);assert.doesNotMatch(module.body,/import type/);
  const widget=await invoke('POST','/mcp',{jsonrpc:'2.0',id:3,method:'resources/read',params:{uri:'ui://roadshow/map-v2.html'}});
  assert.match(widget.body.result.contents[0].text,/ui\/initialize/);
});
test('modern discovery negotiates 2026-07-28 and returns required result and cache metadata',async()=>{
  const response=await invoke('POST','/mcp',modernMessage('discover','server/discover'),modernHeaders('server/discover'));
  assert.equal(response.status,200);
  assert.deepEqual(response.body.result.supportedVersions,['2026-07-28']);
  assert.equal(response.body.result.resultType,'complete');
  assert.equal(response.body.result.cacheScope,'public');
  assert.equal(response.body.result.ttlMs,300000);
  assert.equal(response.body.result._meta['io.modelcontextprotocol/serverInfo'].name,'Roadshow Maps');
  assert.equal(response.headers['MCP-Protocol-Version'],'2026-07-28');
});
test('modern routing headers are required and must match the JSON-RPC body',async()=>{
  const bad=await invoke('POST','/mcp',modernMessage(10,'tools/list'),modernHeaders('resources/list'));
  assert.equal(bad.status,400);
  assert.equal(bad.body.error.code,-32020);
  const missing=await invoke('POST','/mcp',modernMessage(11,'tools/list'),{});
  assert.equal(missing.status,400);
  assert.equal(missing.body.error.code,-32020);
});
test('modern tools and interactive resource are discoverable with Apps SDK metadata',async()=>{
  const listed=await invoke('POST','/mcp',modernMessage(20,'tools/list'),modernHeaders('tools/list'));
  assert.equal(listed.status,200);
  assert.equal(listed.body.result.resultType,'complete');
  assert.equal(listed.body.result.tools.length,3);
  for(const tool of listed.body.result.tools){
    assert.deepEqual(tool.securitySchemes,[{type:'noauth'}]);
    assert.deepEqual(tool._meta.securitySchemes,[{type:'noauth'}]);
    assert.equal(tool._meta.ui.resourceUri,'ui://roadshow/map-v2.html');
    assert.equal(tool._meta['openai/outputTemplate'],'ui://roadshow/map-v2.html');
    assert.equal(tool.inputSchema.additionalProperties,false);
    assert.equal(tool.outputSchema.type,'object');
  }
  const resources=await invoke('POST','/mcp',modernMessage(21,'resources/list'),modernHeaders('resources/list'));
  assert.equal(resources.body.result.resources[0].mimeType,'text/html;profile=mcp-app');
  const uri=resources.body.result.resources[0].uri;
  const resource=await invoke('POST','/mcp',modernMessage(22,'resources/read',{uri}),modernHeaders('resources/read',uri));
  assert.equal(resource.body.result.resultType,'complete');
  assert.equal(resource.body.result.contents[0]._meta.ui.prefersBorder,true);
  assert.match(resource.body.result.contents[0].text,/leaflet/i);
});
test('modern tools/call creates, updates, and displays a public tour route',async()=>{
  const destinations=[stop(30,{airportCode:'AAA'}),stop(31,{airportCode:'BBB',travelMode:'flight'})];
  const create=await invoke('POST','/mcp',modernMessage(30,'tools/call',{name:'create_tour_route',arguments:{title:'Modern MCP route',destinations}}),modernHeaders('tools/call','create_tour_route'));
  assert.equal(create.status,200);
  assert.equal(create.body.result.resultType,'complete');
  assert.equal(create.body.result.isError,false);
  const routeId=create.body.result.structuredContent.id;
  const update=await invoke('POST','/mcp',modernMessage(31,'tools/call',{name:'update_tour_route',arguments:{routeId,title:'Modern MCP route updated'}}),modernHeaders('tools/call','update_tour_route'));
  assert.equal(update.body.result.structuredContent.title,'Modern MCP route updated');
  const show=await invoke('POST','/mcp',modernMessage(32,'tools/call',{name:'show_tour_route',arguments:{routeId}}),modernHeaders('tools/call','show_tour_route'));
  assert.equal(show.body.result.structuredContent.id,routeId);
  assert.match(show.body.result.content[0].text,/Modern MCP route updated/);
});
test('legacy negotiation remains compatible and notifications return an empty 202 response',async()=>{
  const legacy=await invoke('POST','/mcp',{jsonrpc:'2.0',id:40,method:'initialize',params:{protocolVersion:'2026-07-28',capabilities:{},clientInfo:{name:'legacy-test',version:'1'}}});
  assert.equal(legacy.body.result.protocolVersion,'2025-11-25');
  const supported=await invoke('POST','/mcp',{jsonrpc:'2.0',id:41,method:'initialize',params:{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'legacy-test',version:'1'}}});
  assert.equal(supported.body.result.protocolVersion,'2025-03-26');
  const notification=await invoke('POST','/mcp',{jsonrpc:'2.0',method:'notifications/initialized'});
  assert.equal(notification.status,202);
  assert.equal(notification.body,undefined);
});
test('ChatGPT origins can preflight Streamable HTTP while unrelated origins remain blocked',async()=>{
  const options=await invoke('OPTIONS','/mcp',undefined,{origin:'https://chatgpt.com'});
  assert.equal(options.status,204);
  assert.equal(options.headers['Access-Control-Allow-Origin'],'https://chatgpt.com');
  assert.match(options.headers['Access-Control-Allow-Headers'],/Mcp-Method/);
  assert.equal((await invoke('OPTIONS','/mcp',undefined,{origin:'https://evil.example'})).status,403);
});
test('hosted share URLs and origin validation use the Render service domain',async()=>{
  const old=process.env.RENDER_EXTERNAL_URL;
  process.env.RENDER_EXTERNAL_URL='https://roadshow-test.onrender.com';
  try {
    const result=await invoke('POST','/api/routes',{title:'Hosted flight',destinations:[stop(0,{airportCode:'AAA'}),stop(1,{airportCode:'BBB',travelMode:'flight'})]},{origin:'https://roadshow-test.onrender.com'});
    assert.equal(result.status,201);
    assert.ok(result.body.shareUrl.startsWith('https://roadshow-test.onrender.com/r/'));
    assert.equal((await invoke('GET','/health')).body.mode,'hosted');
  } finally {if(old===undefined)delete process.env.RENDER_EXTERNAL_URL;else process.env.RENDER_EXTERNAL_URL=old;}
});
test.after(async()=>{globalThis.fetch=originalFetch;await rm(temp,{recursive:true,force:true});});



