import { renderTourMap } from '/map-ui.js';

const root = document.getElementById('app');
const localMode = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const safe = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const airports = [
  ['AZO','Kalamazoo/Battle Creek',42.235,-85.5521], ['GRR','Grand Rapids',42.8808,-85.5228],
  ['DTW','Detroit Metro',42.2162,-83.3554], ['ORD',"Chicago O’Hare",41.9742,-87.9073],
  ['MDW','Chicago Midway',41.7868,-87.7522], ['FWA','Fort Wayne',40.9785,-85.1951],
  ['MSP','Minneapolis–Saint Paul',44.8848,-93.2223], ['DSM','Des Moines',41.534,-93.6631],
  ['OMA','Omaha Eppley',41.3032,-95.8941], ['DEN','Denver',39.8561,-104.6737],
  ['LAX','Los Angeles',33.9416,-118.4085], ['JFK','New York JFK',40.6413,-73.7781],
  ['ATL','Atlanta',33.6407,-84.4277], ['DFW','Dallas/Fort Worth',32.8998,-97.0403],
  ['BNA','Nashville',36.1263,-86.6774], ['SEA','Seattle–Tacoma',47.4502,-122.3088],
  ['MIA','Miami',25.7959,-80.287], ['LHR','London Heathrow',51.47,-0.4543],
  ['CDG','Paris Charles de Gaulle',49.0097,2.5479], ['FRA','Frankfurt',50.0379,8.5622],
  ['SYD','Sydney',-33.9399,151.1753], ['NRT','Tokyo Narita',35.772,140.3929]
];
let draft = { title: 'My tour', destinations: [] }, editorMap, editing = -1, currentRoute;
try { const saved = JSON.parse(localStorage.getItem('roadshow-draft')); if (saved?.destinations) draft = saved; } catch {}
function persist() { try { localStorage.setItem('roadshow-draft', JSON.stringify(draft)); } catch {} }
async function request(path, options = {}) {
  let response;
  try { response = await fetch(path, { ...options, headers: { 'Content-Type':'application/json', ...options.headers } }); }
  catch { throw new Error(localMode ? 'Cannot reach Roadshow Maps. Keep the launcher window running, then try again.' : 'Cannot reach Roadshow Maps. Refresh the page and try again shortly.'); }
  const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Request failed.'); return data;
}
function download(name, data) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type:'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function showError(error) { const el = document.getElementById('status'); if (el) { el.textContent = error.message || error; el.className = 'notice error'; } }
function cleanup() { editorMap?.remove(); editorMap = null; root.__tourMap?.remove(); root.__tourMap = null; }
function editor() {
  cleanup(); root.className = 'editor-shell';
  root.innerHTML = `<header class="editor-header"><a class="wordmark" href="/">ROADSHOW<span>MAPS</span></a><nav><button id="example">Load example</button><button id="export">Export JSON</button><label class="button">Import JSON / CSV<input id="import" type="file" accept=".json,.csv,application/json,text/csv" hidden></label></nav></header>
  <section class="editor-intro"><div><p class="kicker">THE TOUR STARTS HERE</p><h1>Every stop. In your order.</h1><p>Build your itinerary, trace the roads, and connect the airports.</p></div><div class="capacity">Up to <strong>1,000</strong> ordered stops</div></section>
  <main class="editor-grid"><section class="workspace"><div class="title-bar"><label>Tour name<input id="title" maxlength="300" value="${safe(draft.title)}"></label><button class="primary" id="calculate">Calculate &amp; save map</button></div><div id="status" class="notice" role="status">Add two stops to start. Click the map to choose an exact location.</div><div class="editor-map-frame"><div id="editor-map" aria-label="Click to choose a stop location"></div><div class="preview-label">Stop order preview · Calculate for road routes</div></div>
  <form id="stop-form" class="stop-form"><h2 id="form-heading">Add a stop</h2><p class="form-help">Click the map or enter coordinates. Use an airport preset for flights.</p><div class="fields"><label class="wide">Venue or stop name<input name="venue" required maxlength="300" placeholder="Venue, city, or airport"></label><label>Concert date<input name="date" type="date"></label><label>Travel from previous stop<select name="travelMode"><option value="drive">Drive</option><option value="flight">Flight</option></select></label><label class="wide">Address<input name="address" placeholder="Street address or location description"></label><label class="wide">Airport preset<select name="preset"><option value="">Choose an airport (optional)</option>${airports.map(a => `<option value="${a[0]}">${a[0]} · ${safe(a[1])}</option>`).join('')}</select></label><label>Latitude<input name="latitude" type="number" step="any" min="-90" max="90" required placeholder="Click map"></label><label>Longitude<input name="longitude" type="number" step="any" min="-180" max="180" required placeholder="Click map"></label><label>Airport code<input name="airportCode" maxlength="4" placeholder="IATA / ICAO"></label><div class="form-buttons"><button class="primary" id="add-stop">Add stop</button><button id="cancel-edit" type="button" hidden>Cancel edit</button></div></div><p class="form-help">For a flight: add the departure airport, then add the arrival airport with “Flight” selected. Flight mileage is great-circle distance; schedules and flight times are not estimated.</p></form>
  <details class="import-help"><summary>Import format &amp; connection</summary><p>JSON: an array of stops, or an object with <code>title</code> and <code>destinations</code>. CSV headers: <code>venue,address,date,latitude,longitude,travelMode,airportCode</code>. Coordinates let large tours skip address lookup. Use <code>flight</code> only for travel between two airport stops.</p><p>MCP endpoint: <code>${safe(location.origin)}/mcp</code>. ${localMode ? 'Saved URLs work on this computer while Roadshow is running.' : 'Use a saved map URL to open your tour in a browser.'} Export JSON to back up a tour.</p></details></section>
  <aside class="draft-panel"><div class="panel-top"><h2>The itinerary</h2><span id="stop-count"></span></div><div id="draft-stops"></div><section class="saved-tours"><h3>Saved tours</h3><div id="saved-list">Loading…</div></section></aside></main>`;
  const form = document.getElementById('stop-form');
  document.getElementById('title').oninput = e => { draft.title = e.target.value; persist(); };
  document.getElementById('example').onclick = () => {
    if (draft.destinations.length && !confirm('Replace the current draft with an example? Saved tours will remain available.')) return;
    draft = { title:'Midwest tour example', destinations:[
      { venue:'Kalamazoo', address:'Downtown Kalamazoo, MI', latitude:42.2917, longitude:-85.5872 },
      { venue:'Chicago', address:'Downtown Chicago, IL', latitude:41.8781, longitude:-87.6298 },
      { venue:'Detroit', address:'Downtown Detroit, MI', latitude:42.3314, longitude:-83.0458 }
    ] }; editing = -1; persist(); editor();
  };
  document.getElementById('export').onclick = () => download('roadshow-tour.json', draft);
  document.getElementById('import').onchange = async e => {
    try {
      const file = e.target.files[0]; if (!file) return;
      if (file.size > 10 * 1024 * 1024) throw new Error('Choose a file smaller than 10 MB.');
      const text = (await file.text()).replace(/^\uFEFF/, '');
      let parsed = file.name.toLowerCase().endsWith('.csv') ? parseCSV(text) : JSON.parse(text);
      if (Array.isArray(parsed)) parsed = { title:draft.title, destinations:parsed };
      if (!Array.isArray(parsed.destinations) || parsed.destinations.length > 1000) throw new Error('Import requires a destinations array with at most 1,000 stops.');
      const stops = parsed.destinations.map((s, i) => {
        if (!s || typeof s.venue !== 'string' || !s.venue.trim()) throw new Error(`Stop ${i + 1} needs a venue name.`);
        if (!Number.isFinite(Number(s.latitude)) || !Number.isFinite(Number(s.longitude)) || s.latitude === '' || s.longitude === '' || s.latitude == null || s.longitude == null || Math.abs(Number(s.latitude)) > 90 || Math.abs(Number(s.longitude)) > 180) throw new Error(`Stop ${i + 1} needs valid latitude and longitude.`);
        if (s.travelMode && !['drive','flight'].includes(s.travelMode)) throw new Error(`Stop ${i + 1}: travelMode must be drive or flight.`);
        return { venue:s.venue, address:s.address || s.venue, date:s.date || undefined, latitude:Number(s.latitude), longitude:Number(s.longitude), travelMode:s.travelMode || 'drive', airportCode:s.airportCode?.toUpperCase() || undefined };
      });
      if (draft.destinations.length && !confirm(`Replace your draft with ${stops.length} imported stops?`)) return;
      draft = { title:String(parsed.title || 'Imported tour'), destinations:stops }; editing = -1; persist(); editor();
    } catch (e) { showError(e); }
  };
  form.elements.preset.onchange = e => {
    const a = airports.find(a => a[0] === e.target.value); if (!a) return;
    form.elements.venue.value = `${a[0]} · ${a[1]}`; form.elements.address.value = `${a[1]} Airport (${a[0]})`;
    form.elements.latitude.value = a[2]; form.elements.longitude.value = a[3]; form.elements.airportCode.value = a[0];
    editorMap?.setView([a[2], a[3]], 9);
  };
  form.onsubmit = e => {
    e.preventDefault();
    if (draft.destinations.length >= 1000 && editing < 0) return showError('A tour supports up to 1,000 stops.');
    const values = Object.fromEntries(new FormData(form));
    const s = { venue:values.venue.trim(), address:values.address.trim() || values.venue.trim(), date:values.date || undefined, latitude:Number(values.latitude), longitude:Number(values.longitude), travelMode:values.travelMode, airportCode:values.airportCode.trim().toUpperCase() || undefined };
    const index = editing < 0 ? draft.destinations.length : editing;
    if (index > 0 && s.travelMode === 'flight' && (!s.airportCode || !draft.destinations[index - 1]?.airportCode)) return showError('A flight needs airport codes on both the previous stop and this stop.');
    if (editing >= 0) draft.destinations[editing] = s; else draft.destinations.push(s);
    editing = -1; persist(); editor();
  };
  document.getElementById('cancel-edit').onclick = () => { editing = -1; editor(); };
  document.getElementById('calculate').onclick = async e => {
    if (draft.destinations.length < 2) return showError('Add at least two stops before calculating.');
    const button = e.currentTarget; button.disabled = true; button.textContent = 'Calculating route…';
    const status = document.getElementById('status'); status.className = 'notice'; status.textContent = 'Calculating roads and flight legs in order. Large tours can take a few minutes.';
    try { const route = await request('/api/routes', { method:'POST', body:JSON.stringify(draft) }); history.pushState({}, '', `/r/${route.id}`); showRoute(route); }
    catch (e) { showError(e); button.disabled = false; button.textContent = 'Calculate & save map'; }
  };
  request('/api/routes').then(routes => {
    const el = document.getElementById('saved-list'); if (!el) return;
    el.innerHTML = routes.length ? routes.sort((a,b) => b.updatedAt.localeCompare(a.updatedAt)).map(r => `<a href="/r/${safe(r.id)}">${safe(r.title)}<span>${r.stops} stops</span></a>`).join('') : '<p>Your calculated tours will appear here.</p>';
  }).catch(e => { const el = document.getElementById('saved-list'); if (el) el.textContent = e.message; });
  updateStops();
  if (window.L) {
    editorMap = L.map('editor-map').setView([41.9,-86.5], 6);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom:19, attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(editorMap);
    const points = draft.destinations.filter(s => Number.isFinite(s.latitude) && Number.isFinite(s.longitude));
    points.forEach((s,i) => L.marker([s.latitude,s.longitude], { icon:L.divIcon({ className:'', html:`<span class="map-marker">${i + 1}</span>`, iconSize:[30,30], iconAnchor:[15,15] }) }).addTo(editorMap).bindPopup(safe(s.venue)));
    if (points.length > 1) { L.polyline(points.map(s => [s.latitude,s.longitude]), { color:'#e94055',dashArray:'5 8',weight:2 }).addTo(editorMap); editorMap.fitBounds(points.map(s => [s.latitude,s.longitude]), { padding:[35,35],maxZoom:10 }); }
    let pin;
    editorMap.on('click', e => { form.elements.latitude.value = e.latlng.lat.toFixed(6); form.elements.longitude.value = e.latlng.lng.toFixed(6); pin?.remove(); pin = L.circleMarker(e.latlng,{radius:8,color:'#e94055'}).addTo(editorMap); document.getElementById('status').textContent = 'Location selected. Add a venue name, then choose Add stop.'; });
  } else document.getElementById('editor-map').innerHTML = '<p class="map-unavailable">The map library could not load. Check your internet connection and refresh. You can still add stops by coordinates and import JSON.</p>';
}
function updateStops() {
  document.getElementById('stop-count').textContent = `${draft.destinations.length} stops`;
  document.getElementById('draft-stops').innerHTML = draft.destinations.length ? draft.destinations.map((s,i) => `<article class="draft-row"><span class="stop-number">${i+1}</span><div><strong>${safe(s.venue)}</strong><p>${safe(s.date || 'Date not set')} · ${i ? s.travelMode === 'flight' ? 'Flight' : 'Drive' : 'Start'}</p><p>${safe(s.address)}</p><div class="row-controls"><button data-action="edit" data-i="${i}">Edit</button><button data-action="earlier" data-i="${i}" ${i === 0 ? 'disabled' : ''}>Earlier</button><button data-action="later" data-i="${i}" ${i === draft.destinations.length-1 ? 'disabled' : ''}>Later</button><button data-action="remove" data-i="${i}">Remove</button></div></div></article>`).join('') : '<div class="empty-state"><h3>Your first stop awaits.</h3><p>Choose a location on the map, enter its name, and add it to the tour.</p><p>Have a full itinerary? Import JSON or CSV to add up to 1,000 stops.</p></div>';
  document.getElementById('draft-stops').onclick = e => {
    const button = e.target.closest('button[data-action]'); if (!button) return;
    const i = Number(button.dataset.i), action = button.dataset.action;
    if (action === 'edit') {
      editing = i; const form = document.getElementById('stop-form'), s = draft.destinations[i];
      for (const field of ['venue','address','date','latitude','longitude','travelMode','airportCode']) form.elements[field].value = s[field] ?? (field === 'travelMode' ? 'drive' : '');
      document.getElementById('form-heading').textContent = `Edit stop ${i + 1}`; document.getElementById('add-stop').textContent = 'Save stop'; document.getElementById('cancel-edit').hidden = false; form.scrollIntoView({ behavior:'smooth',block:'center' }); return;
    }
    if (action === 'remove') draft.destinations.splice(i,1);
    if (action === 'earlier' && i > 0) [draft.destinations[i-1], draft.destinations[i]] = [draft.destinations[i],draft.destinations[i-1]];
    if (action === 'later' && i < draft.destinations.length-1) [draft.destinations[i+1],draft.destinations[i]] = [draft.destinations[i],draft.destinations[i+1]];
    editing = -1; persist(); editor();
  };
}
function parseCSV(text) {
  const rows = []; let row = [], value = '', quoted = false;
  for (let i=0;i<text.length;i++) {
    const c = text[i];
    if (c === '"') { if (quoted && text[i+1] === '"') { value += '"'; i++; } else quoted = !quoted; }
    else if (!quoted && (c === ',' || c === '\n')) { row.push(value); value = ''; if (c === '\n') { if(row.some(v=>v.trim())) rows.push(row); row=[]; } }
    else if (c !== '\r' || quoted) value += c;
  }
  if (quoted) throw new Error('CSV has an unclosed quoted field.');
  row.push(value); if(row.some(v=>v.trim())) rows.push(row);
  const headers = rows.shift()?.map(h=>h.trim());
  if (!headers?.includes('venue') || !headers.includes('latitude') || !headers.includes('longitude')) throw new Error('CSV needs venue, latitude, and longitude headers.');
  return rows.map(values => Object.fromEntries(headers.map((h,i)=>[h,(values[i] || '').trim()])));
}
function showRoute(route) {
  cleanup(); currentRoute = route; renderTourMap(root, route);
  const controls = document.createElement('nav'); controls.className = 'route-editor-actions';
  controls.innerHTML = `<button id="edit-route">Edit itinerary</button><button id="download-route">Export JSON</button><a href="/">Tour builder</a><span>${localMode ? 'Saved on this computer · Keep Roadshow running to open this URL' : 'Saved tour map · Share this URL to open your itinerary'}</span>`;
  root.prepend(controls);
  document.getElementById('download-route').onclick = () => download('roadshow-tour.json', route);
  document.getElementById('edit-route').onclick = () => { draft = { title:route.title,destinations:route.destinations.map(({legFromPrevious,...s})=>s) }; persist(); history.pushState({}, '', '/'); editor(); };
}
async function load() {
  const id = location.pathname.match(/^\/r\/([^/]+)$/)?.[1];
  if (!id) return editor();
  try { showRoute(await request(`/api/routes/${encodeURIComponent(id)}`)); }
  catch (e) { cleanup(); root.className='editor-shell'; root.innerHTML=`<main class="loading"><h1>Tour unavailable</h1><p>${safe(e.message)}</p><a href="/">Open tour builder</a></main>`; }
}
window.addEventListener('popstate', load);
load();
