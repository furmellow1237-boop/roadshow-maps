import L from "leaflet";
import type { TourRoute } from "./types.js";

type RenderOptions = { embedded?: boolean };
const num = (n: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(n);
const duration = (minutes: number) => { const total = Math.round(minutes); const h = Math.floor(total / 60), m = total % 60; return h ? `${h} hr ${m} min` : `${m} min`; };
const dateText = (date?: string) => date ? new Date(`${date.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "Date not set";
const safe = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export function renderTourMap(root: HTMLElement, route: TourRoute, opts: RenderOptions = {}) {
  const stops = route.destinations || [];
  if (!stops.length) throw new Error("The route has no destinations.");
  const controls = root.querySelector(".route-editor-actions");
  const oldMap = (root as any).__tourMap as L.Map | undefined;
  oldMap?.remove();
  let theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  try { theme = localStorage.getItem("roadshow-theme") || theme; } catch {}
  root.className = `tour-shell ${theme}${opts.embedded ? " embedded" : ""}`;
  const legText = (s: typeof stops[number], i: number) => {
    if (!i) return '<span class="leg-detail first-leg">Tour starts here</span>';
    const leg = s.legFromPrevious;
    return `<span class="leg-detail"><span>${leg?.mode === "flight" ? "Flight · " : ""}${num(leg?.distanceMiles || 0)} mi</span><span>${leg?.mode === "flight" ? "Great-circle distance" : duration(leg?.durationMinutes || 0)}</span><span class="cumulative">${num(leg?.cumulativeMiles || 0)} mi cumulative travel</span></span>`;
  };
  root.innerHTML = `<header class="tour-header"><div class="brand"><span class="brand-icon">RM</span><span class="brand-label">ROADSHOW MAPS</span></div><div class="header-actions"><button class="theme-btn" aria-label="Switch map color mode">${theme === "dark" ? "Light" : "Dark"} mode</button><button class="share-btn">Copy map link</button></div></header>
  <div class="tour-title-row"><div><p class="eyebrow">TOUR ITINERARY · ${stops.length} STOPS</p><h1>${safe(route.title)}</h1></div><div class="route-totals"><div><b>${num(route.totalDistanceMiles)} mi</b><span>driving</span></div><div><b>${duration(route.totalDurationMinutes)}</b><span>estimated driving time</span></div>${route.totalFlightMiles ? `<div><b>${num(route.totalFlightMiles)} mi</b><span>flight distance</span></div>` : ""}</div></div>
  <div class="tour-layout"><section class="map-frame"><div id="map" aria-label="Interactive tour route map"></div><div class="map-legend"><span class="legend-line"></span>Driving route <span class="legend-flight"></span>Flight (great circle)<span class="legend-dot">1</span>Stop <button class="fit-map">Fit all stops</button></div></section><aside class="stop-panel"><div class="stop-heading"><div><p class="eyebrow">THE ITINERARY</p><h2>Tour stops</h2></div><span class="stop-count">${stops.length}</span></div><div class="stop-list">${stops.map((s,i) => `<button class="stop-row" data-index="${i}"><span class="stop-number">${i+1}</span><span class="stop-copy"><b>${safe(s.venue)}</b><span class="stop-date">${safe(dateText(s.date))}</span><span class="stop-address">${safe(s.address)}</span>${legText(s,i)}</span></button>`).join("")}</div></aside></div>
  <footer class="tour-footer"><span>DRIVING ROUTES BY OSRM · FLIGHTS ARE DISTANCE ESTIMATES</span><span>OPENSTREETMAP CONTRIBUTORS</span></footer>`;
  if (controls && !opts.embedded) root.prepend(controls);
  const mapEl = root.querySelector<HTMLElement>("#map")!;
  let map: L.Map | undefined;
  const fit = () => {
    if (!map) return;
    const bounds = L.latLngBounds(stops.map(s => [s.latitude, s.longitude] as L.LatLngTuple));
    for (const segment of route.segments || []) for (const point of segment.geometry) bounds.extend(point);
    map.fitBounds(bounds, { padding:[38,38], maxZoom:11 });
  };
  if (L) {
    map = L.map(mapEl, { zoomControl:true, scrollWheelZoom:true, preferCanvas:stops.length > 150 });
    (root as any).__tourMap = map;
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom:19, attribution:'&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors' }).addTo(map);
    const segments = route.segments?.length ? route.segments : [{ mode:"drive", geometry:route.geometry }];
    for (const segment of segments) L.polyline(segment.geometry, { color:segment.mode === "flight" ? "#398dff" : "#e94055", dashArray:segment.mode === "flight" ? "8 8" : undefined, weight:4, opacity:.9 }).addTo(map);
    const markers = stops.map((s,i) => {
      const icon = L.divIcon({ className:"", html:`<span class="map-marker ${i === 0 ? "start" : ""}">${i+1}</span>`,iconSize:[32,32],iconAnchor:[16,16] });
      return L.marker([s.latitude,s.longitude], { icon }).addTo(map!).bindPopup(`<div class="popup"><b>${safe(s.venue)}</b><span>${safe(dateText(s.date))}</span><span>${safe(s.address)}</span>${legText(s,i)}</div>`,{maxWidth:340});
    });
    fit();
    root.querySelectorAll<HTMLButtonElement>(".stop-row").forEach(button => button.addEventListener("click", () => {
      const i = Number(button.dataset.index), s = stops[i]; map!.flyTo([s.latitude,s.longitude],Math.max(map!.getZoom(),11),{duration:.7}); markers[i].openPopup();
    }));
    setTimeout(() => { map?.invalidateSize(); fit(); }, 100);
  } else mapEl.innerHTML = '<p class="map-unavailable">The map library could not load. Check your internet connection and refresh. Your saved itinerary is available alongside the map.</p>';
  root.querySelector(".fit-map")!.addEventListener("click",fit);
  root.querySelector(".theme-btn")!.addEventListener("click",() => {
    theme = theme === "dark" ? "light" : "dark";
    try { localStorage.setItem("roadshow-theme",theme); } catch {}
    root.classList.toggle("dark",theme === "dark"); root.classList.toggle("light",theme === "light");
    root.querySelector(".theme-btn")!.textContent = `${theme === "dark" ? "Light" : "Dark"} mode`;
  });
  root.querySelector(".share-btn")!.addEventListener("click",async e => {
    const button = e.currentTarget as HTMLButtonElement;
    try { await navigator.clipboard.writeText(route.shareUrl); button.textContent = "Link copied"; setTimeout(() => button.textContent = "Copy map link",1800); }
    catch { button.textContent = "Copy URL from address bar"; }
  });
}
