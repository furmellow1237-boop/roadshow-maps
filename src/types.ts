export type DestinationInput = {
  venue: string;
  date?: string;
  address: string;
  latitude?: number;
  longitude?: number;
  travelMode?: "drive" | "flight";
  airportCode?: string;
};

export type Destination = DestinationInput & {
  latitude: number;
  longitude: number;
  legFromPrevious?: { distanceMiles: number; durationMinutes: number; cumulativeMiles: number; mode?: "drive" | "flight" };
};

export type TourRoute = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  destinations: Destination[];
  geometry: [number, number][]; // Leaflet [lat, lon]
  totalDistanceMiles: number;
  totalDurationMinutes: number;
  totalFlightMiles?: number;
  segments?: { mode: "drive" | "flight"; geometry: [number, number][] }[];
  shareUrl: string;
};
