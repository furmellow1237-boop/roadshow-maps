import type { Destination, DestinationInput } from "./types.js";

const OSRM = process.env.OSRM_BASE_URL || "https://router.project-osrm.org";
const NOMINATIM = process.env.NOMINATIM_BASE_URL?.replace(/\/$/, "");
const UA = process.env.NOMINATIM_USER_AGENT || "RoadshowMap/1.0 (contact: configure-NOMINATIM_USER_AGENT)";
const MILES_PER_METER = 0.000621371192;
const geocodeCache = new Map<string, { lat: number; lon: number }>();
let lastGeocodeAt = 0;
let geocodeQueue: Promise<unknown> = Promise.resolve();
let lastOsrmAt = 0;
let osrmQueue: Promise<unknown> = Promise.resolve();

async function getJson(url: string, init?: RequestInit) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45_000);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    if (!response.ok) throw new Error(`Upstream service returned HTTP ${response.status}`);
    return await response.json();
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw new Error("Upstream routing request timed out. Try again shortly.");
    throw error;
  } finally { clearTimeout(timer); }
}

async function geocode(stop: DestinationInput, index: number) {
  if (Number.isFinite(stop.latitude) && Number.isFinite(stop.longitude)) {
    return { lat: stop.latitude!, lon: stop.longitude! };
  }
  const query = stop.address.trim();
  const key = query.toLocaleLowerCase();
  if (!NOMINATIM) throw new Error(`Stop ${index + 1} (${stop.venue}) needs geocoding. Add latitude and longitude, or configure NOMINATIM_BASE_URL with a geocoder you are authorized to use.`);
  const work = geocodeQueue.then(async () => {
    const cached = geocodeCache.get(key);
    if (cached) return cached;
    // Keep even concurrent route requests under Nominatim's public 1 req/sec ceiling.
    const delay = Math.max(0, 1050 - (Date.now() - lastGeocodeAt));
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    lastGeocodeAt = Date.now();
    let rows: any[];
    try {
      rows = await getJson(`${NOMINATIM}/search?format=jsonv2&limit=1&q=${encodeURIComponent(query)}`, {
        headers: { "User-Agent": UA, "Accept-Language": "en" }
      });
    } catch (error) {
      throw new Error(`Could not look up stop ${index + 1} (${stop.venue}): ${error instanceof Error ? error.message : "geocoding failed"}`);
    }
    if (!rows?.length) throw new Error(`No map location found for stop ${index + 1}: “${query}”. Add latitude and longitude to this destination.`);
    const point = { lat: Number(rows[0].lat), lon: Number(rows[0].lon) };
    geocodeCache.set(key, point);
    return point;
  });
  geocodeQueue = work.catch(() => {});
  return work;
}

function requestOsrm(url: string) {
  const work = osrmQueue.then(async () => {
    // Public OSRM demos request no more than one request per second.
    const delay = Math.max(0, 1050 - (Date.now() - lastOsrmAt));
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    lastOsrmAt = Date.now();
    return getJson(url, { headers: { "User-Agent": process.env.OSRM_USER_AGENT || "RoadshowMap/1.0" } });
  });
  osrmQueue = work.catch(() => {});
  return work;
}

async function calculateDrivingRoute(inputs: DestinationInput[]) {
  if (inputs.length < 2) throw new Error("A driving route needs at least two destinations.");
  const points: { lat: number; lon: number }[] = [];
  for (let i = 0; i < inputs.length; i++) points.push(await geocode(inputs[i], i));
  const stops: Destination[] = inputs.map((s, i) => ({ ...s, latitude: points[i].lat, longitude: points[i].lon }));
  const fullGeometry: [number, number][] = [];
  let cumulativeMiles = 0;
  let cumulativeMinutes = 0;
  // OSRM public instances commonly cap a single request at about 100 coordinates.
  // Chunks overlap by one stop so all adjacent legs remain in the supplied order.
  for (let start = 0; start < points.length - 1; start += 99) {
    const end = Math.min(start + 100, points.length);
    const segment = points.slice(start, end);
    const coordinates = segment.map(p => `${p.lon},${p.lat}`).join(";");
    let result: any;
    try {
      result = await requestOsrm(`${OSRM}/route/v1/driving/${coordinates}?overview=full&geometries=geojson&steps=false`);
    } catch (error) {
      throw new Error(`Driving route failed near stops ${start + 1}–${end}: ${error instanceof Error ? error.message : "OSRM unavailable"}`);
    }
    if (result.code !== "Ok" || !result.routes?.[0]) {
      const leg = result.waypoints?.findIndex((w: any) => w?.distance > 100_000) ?? -1;
      throw new Error(`No drivable route found${leg >= 0 ? ` near stop ${start + leg + 1}` : ` for stops ${start + 1}–${end}`}. Check the addresses and stop order.`);
    }
    const route = result.routes[0];
    if (!Array.isArray(route.legs) || route.legs.length !== segment.length - 1 || !Array.isArray(route.geometry?.coordinates) || route.geometry.coordinates.some((p: any) => !Array.isArray(p) || p.length < 2 || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) || route.legs.some((leg: any) => !Number.isFinite(leg.distance) || leg.distance < 0 || !Number.isFinite(leg.duration) || leg.duration < 0)) throw new Error("Routing service returned incomplete route data. Please retry.");
    for (const c of route.geometry.coordinates) {
      const point: [number, number] = [c[1], c[0]];
      if (fullGeometry.length && point[0] === fullGeometry.at(-1)![0] && point[1] === fullGeometry.at(-1)![1]) continue;
      fullGeometry.push(point);
    }
    route.legs.forEach((leg: any, localIndex: number) => {
      const destinationIndex = start + localIndex + 1;
      const distanceMiles = leg.distance * MILES_PER_METER;
      const durationMinutes = leg.duration / 60;
      cumulativeMiles += distanceMiles;
      cumulativeMinutes += durationMinutes;
      stops[destinationIndex].legFromPrevious = { distanceMiles, durationMinutes, cumulativeMiles };
    });
    if (end === points.length) break;
  }
  return {
    destinations: stops,
    geometry: fullGeometry,
    totalDistanceMiles: cumulativeMiles,
    totalDurationMinutes: cumulativeMinutes
  };
}

// Flight legs are airport-to-airport great-circle distances, not scheduled flights.
function flightArc(a: Destination, b: Destination) {
  const rad = Math.PI / 180;
  const vector = (p: Destination) => [Math.cos(p.latitude * rad) * Math.cos(p.longitude * rad), Math.cos(p.latitude * rad) * Math.sin(p.longitude * rad), Math.sin(p.latitude * rad)];
  const va = vector(a), vb = vector(b);
  const angle = Math.acos(Math.max(-1, Math.min(1, va.reduce((sum, v, i) => sum + v * vb[i], 0))));
  const geometry: [number, number][] = [];
  for (let i = 0; i <= 64; i++) {
    const t = i / 64;
    if (angle < 1e-8 || Math.abs(Math.sin(angle)) < 1e-8) {
      geometry.push([a.latitude + (b.latitude - a.latitude) * t, a.longitude + (b.longitude - a.longitude) * t]);
    } else {
      const x = va.map((v, j) => (Math.sin((1 - t) * angle) * v + Math.sin(t * angle) * vb[j]) / Math.sin(angle));
      const lat = Math.atan2(x[2], Math.hypot(x[0], x[1])) / rad;
      let lon = Math.atan2(x[1], x[0]) / rad;
      const previous = geometry.at(-1)?.[1] ?? a.longitude;
      while (lon - previous > 180) lon -= 360;
      while (lon - previous < -180) lon += 360;
      geometry.push([lat, lon]);
    }
  }
  return { geometry, distanceMiles: angle * 3958.7613 };
}

export async function calculateRoute(inputs: DestinationInput[]) {
  if (!Array.isArray(inputs) || inputs.length < 2 || inputs.length > 1000) throw new Error("Supply between 2 and 1,000 sequential destinations.");
  for (const [i, s] of inputs.entries()) {
    if (!s || typeof s.venue !== "string" || !s.venue.trim() || typeof s.address !== "string" || !s.address.trim()) throw new Error(`Stop ${i + 1} needs a name and address.`);
    if ((s.latitude === undefined) !== (s.longitude === undefined)) throw new Error(`Stop ${i + 1} needs both latitude and longitude.`);
    if (s.latitude !== undefined && (!Number.isFinite(s.latitude) || Math.abs(s.latitude) > 90 || !Number.isFinite(s.longitude) || Math.abs(s.longitude!) > 180)) throw new Error(`Stop ${i + 1} has invalid coordinates.`);
    if (s.travelMode && !["drive", "flight"].includes(s.travelMode)) throw new Error(`Stop ${i + 1} has an invalid travel mode.`);
    if (s.airportCode !== undefined && (typeof s.airportCode !== "string" || !/^[A-Za-z0-9]{3,4}$/.test(s.airportCode))) throw new Error(`Stop ${i + 1} needs a 3–4 character airport code.`);
    if (s.travelMode === "flight" && i > 0 && (!s.airportCode || !inputs[i - 1].airportCode)) throw new Error(`Flight to stop ${i + 1} requires airport codes on both endpoints.`);
  }
  const stops: Destination[] = [];
  for (const [i, s] of inputs.entries()) {
    const p = await geocode(s, i);
    if (!Number.isFinite(p.lat) || Math.abs(p.lat) > 90 || !Number.isFinite(p.lon) || Math.abs(p.lon) > 180) throw new Error(`Stop ${i + 1} resolved to invalid coordinates.`);
    stops.push({ ...s, latitude: p.lat, longitude: p.lon });
  }
  const segments: { mode: "drive" | "flight"; geometry: [number, number][] }[] = [];
  let drivingMiles = 0, flightMiles = 0, drivingMinutes = 0, cumulativeMiles = 0;
  let i = 1;
  while (i < stops.length) {
    if (stops[i].travelMode === "flight") {
      const leg = flightArc(stops[i - 1], stops[i]);
      flightMiles += leg.distanceMiles; cumulativeMiles += leg.distanceMiles;
      stops[i].legFromPrevious = { distanceMiles: leg.distanceMiles, durationMinutes: 0, cumulativeMiles, mode: "flight" };
      segments.push({ mode: "flight", geometry: leg.geometry });
      i++;
    } else {
      const start = i - 1;
      while (i < stops.length && stops[i].travelMode !== "flight") i++;
      const result = await calculateDrivingRoute(stops.slice(start, i));
      segments.push({ mode: "drive", geometry: result.geometry });
      drivingMiles += result.totalDistanceMiles; drivingMinutes += result.totalDurationMinutes;
      for (let j = 1; j < result.destinations.length; j++) {
        const leg = result.destinations[j].legFromPrevious!;
        cumulativeMiles += leg.distanceMiles;
        stops[start + j].legFromPrevious = { ...leg, cumulativeMiles, mode: "drive" };
      }
    }
  }
  return { destinations: stops, geometry: segments.flatMap(s => s.geometry), segments, totalDistanceMiles: drivingMiles, totalDurationMinutes: drivingMinutes, totalFlightMiles: flightMiles };
}
