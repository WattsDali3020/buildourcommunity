// Basemap config (hub pick, Dec 1, 2026 9:37 PM ET; Legal map_data_licenses_20261201.md sha c8f7cb8a, section 4.1).
// PRODUCTION: USGS The National Map tiles. This is the policy-compliant move off
// tile.openstreetmap.org, whose tile usage policy does not offer free production tiles to third-party sites.
// DEV ONLY: OpenStreetMap tiles, only when running the dev server with VITE_BASEMAP=osm; the credit
// "© OpenStreetMap contributors" is then always shown in the map's attribution control and in the page footer.
export interface Basemap { id: "usgs" | "usgs-imagery" | "osm"; url: string; attribution: string; credit: string; maxZoom: number }

export const USGS_BASEMAP: Basemap = {
  id: "usgs",
  url: "https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}",
  attribution: 'Map tiles: <a href="https://www.usgs.gov/programs/national-geospatial-program/national-map">U.S. Geological Survey, The National Map</a>',
  credit: "Map tiles: U.S. Geological Survey, The National Map",   // Legal pr21 check (cb1cb183) item 6: no "(public domain)" tag until each MapServer's copyright text is checked
  maxZoom: 16,
};
export const USGS_IMAGERY_BASEMAP: Basemap = {
  id: "usgs-imagery",
  url: "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}",
  attribution: 'Imagery: <a href="https://www.usgs.gov/programs/national-geospatial-program/national-map">U.S. Geological Survey, The National Map</a>',
  credit: "Imagery: U.S. Geological Survey, The National Map",   // Legal 11:35 PM ET Dec 1: exact imagery credit, no "(public domain)"
  maxZoom: 16,
};
/** Daniel design reference (9:42 PM): street/topo or satellite, both USGS in production. */
export const PROD_BASEMAPS: Basemap[] = [USGS_BASEMAP, USGS_IMAGERY_BASEMAP];
export const OSM_DEV_BASEMAP: Basemap = {
  id: "osm",
  url: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
  credit: "Map tiles \u00a9 OpenStreetMap contributors, https://www.openstreetmap.org/copyright. OpenStreetMap data is available under the Open Database License.",
  maxZoom: 19,
};

/** Pure: production builds always get USGS; OSM only in dev with VITE_BASEMAP=osm. */
export function selectBasemap(env: { PROD?: boolean; DEV?: boolean; VITE_BASEMAP?: string }): Basemap {
  return !env.PROD && env.DEV && env.VITE_BASEMAP === "osm" ? OSM_DEV_BASEMAP : USGS_BASEMAP;
}
const viteEnv: any = (typeof import.meta !== "undefined" && (import.meta as any).env) || {};
export const BASEMAP: Basemap = selectBasemap(viteEnv);
/** Basemaps the page may offer: USGS topo and imagery, plus OSM only when the dev flag selected it. */
export const BASEMAP_CHOICES: Basemap[] = BASEMAP.id === "osm" ? [OSM_DEV_BASEMAP, ...PROD_BASEMAPS] : PROD_BASEMAPS;

/** Homepage hero only (GenesisHero), unchanged from main: PR2 scopes the basemap change to /map (Auditor note, Dec 1, 2026). */
export const OSM_TILE_URL = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
export const OSM_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

/** Cherokee County / Canton default view */
export const CHEROKEE_CENTER: [number, number] = [34.2368, -84.4908];
export const CHEROKEE_ZOOM = 10;
