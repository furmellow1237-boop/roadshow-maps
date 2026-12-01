# Roadshow Maps

A browser-based concert tour map and ChatGPT MCP server. Uses Leaflet, OpenStreetMap and OSRM. Supports up to 1,000 stops in the exact supplied order and airport flight legs.

## Deployment

The Dockerfile runs Node.js 24 and local-server.mjs without an npm install or a build. Listen address: 0.0.0.0. Render supplies PORT and RENDER_EXTERNAL_URL. PUBLIC_BASE_URL overrides the share-link origin. Mount durable storage at /app/data for saved tours to survive restarts and redeploys. Free instances have ephemeral storage.

Health: /health. MCP: /mcp. This version has no user sign-in, and its tour API is publicly accessible. Use a single service instance with file storage.

## Maps

Add stops by clicking the map, typing coordinates, or importing JSON/CSV. Coordinates are required in the browser editor; API/MCP address-only inputs need an explicitly configured NOMINATIM_BASE_URL provider. Numbered stops include venue names, dates, addresses, driving time and distance, and cumulative travel mileage. Flight legs connect airport-coded stops, show great-circle distance separately, and do not represent scheduled flights or estimated flight times.

Internet access is required for map tiles, Leaflet assets, and OSRM. Upstream outages return readable errors rather than fabricated road routes. The editor's straight lines are labeled as previews until calculation completes.

## ChatGPT

Add the deployed HTTPS /mcp endpoint as a custom MCP server with no authentication. Exposed tools: create_tour_route, update_tour_route, show_tour_route. Optional UI resource: ui://roadshow/map.html. Live ChatGPT UI verification is required after connection.

## Validation

Native Node tests cover 250 ordered stops, 100-point overlapping OSRM batches, flight/driving totals, input validation, API/MCP persistence, widget resources, and hosted share URLs. Tests use mocked OSRM responses; live routing is verified separately after deployment.
