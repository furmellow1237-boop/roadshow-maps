# Roadshow Maps

Browser-based concert tour mapping using Leaflet, OpenStreetMap, and OSRM, with airport flight legs and an HTTP MCP endpoint for ChatGPT.

## Runtime

Docker runs Node.js 24 and `local-server.mjs`. No build or npm dependencies are needed. Health endpoint: `/health`. MCP endpoint: `/mcp`.

## Hosting

Set `HOST=0.0.0.0`. Render supplies `PORT` and `RENDER_EXTERNAL_URL`; use `PUBLIC_BASE_URL` to override the public origin. Set `DATA_DIR` to a persistent disk mount for durable saved tours. Without persistent storage, saved tours are lost when the instance is replaced or redeployed. This version has no account sign-in and its tour API is publicly accessible.

## Tour input

Add stops by clicking the map or entering coordinates. JSON and CSV imports accept up to 1,000 stops. Venue name, address or location label, date, latitude and longitude remain in the supplied order. Address-only MCP inputs require an explicitly configured Nominatim-compatible geocoder. OSRM provides actual road distances and estimated driving times. Flights between two airport-coded stops use great-circle distances and do not estimate schedules or flight times.

## ChatGPT

Connect the deployed HTTPS URL ending in `/mcp` as a custom MCP server, with no authentication for this version. Tools: `create_tour_route`, `update_tour_route`, `show_tour_route`. Optional map resource: `ui://roadshow/map.html`.

## Checks

`node --test tests/local.test.mjs` covers 250 ordered stops, overlapping OSRM batches, mixed flight/driving totals, validation, persistence, API and MCP handling, and hosted share URLs. Live provider and ChatGPT UI tests remain deployment checks.
