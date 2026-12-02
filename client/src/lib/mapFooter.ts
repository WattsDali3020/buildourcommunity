// /map "Data sources and attribution" footer. VERBATIM from Legal map_data_licenses_20261201.md (sha256 c8f7cb8a...5025),
// section 5.1 (current /map) and section 5.3 (LODES, PR2), with every [bracket] filled from the shipped run's files.
// No "Census Data API" sentence (section 5.2): the page uses file downloads only (www2.census.gov, lehd.ces.census.gov).
// Lines marked BUILDER are not in the Legal file and are flagged for Legal review (USGS basemap; tract/block-group outlines).
import { BASEMAP, type Basemap } from "@/lib/mapTiles";

export const LEGAL_MAP_LICENSES_SHA256 = "c8f7cb8a9c376560d8e198969d160a7058b4a7b0808d9fafe030c4fc0d515025";
const ACCESSED = "December 1, 2026";

export const FOOTER_HEADING = "Data sources and attribution";
export const FOOTER_PARAS = [
  "Early estimates on this page are model outputs from this project's own calculations, not official statistics of the U.S. Census Bureau or of any other agency. The U.S. Census Bureau is the source of the original public data only. This product is not endorsed or certified by the U.S. Census Bureau.",
  "American Community Survey figures are estimates and have margins of error. They are used here as model inputs, not as a published ACS table.",
] as const;

export const FOOTER_SOURCES_LEGAL = [
  `\u2022 U.S. Census Bureau, American Community Survey 5-year estimates, county, tables B01003, B17001, B19301, B23025, B25001, B25002, B25024, B25034, B25064, C24010, C24070, vintage 2020\u20132024, https://www2.census.gov/programs-surveys/acs/summary_file/2024/table-based-SF/data/5YRData/, accessed ${ACCESSED}.`,
  `\u2022 U.S. Census Bureau, County Business Patterns, county, vintage 2023, https://www2.census.gov/programs-surveys/cbp/datasets/2023/cbp23co.zip, accessed ${ACCESSED}. Used for local jobs (storefronts and industrial) and business inputs. Employment in CBP is noise-infused; Census noise flags are shown where the page reports a sector change.`,
  `\u2022 U.S. Census Bureau, County Business Patterns, county, vintage 2019, https://www2.census.gov/programs-surveys/cbp/datasets/2019/cbp19co.zip, accessed ${ACCESSED}. Used only for the 2019 to 2023 job-growth reading.`,
  `\u2022 U.S. Census Bureau, Cartographic Boundary Files, counties and county-equivalents, 1:20,000,000, vintage 2024, https://www2.census.gov/geo/tiger/GENZ2024/shp/cb_2024_us_county_20m.zip, accessed ${ACCESSED}. Map outlines only. These are generalized boundaries for small-scale thematic mapping. They are not legal land descriptions and are not a determination of jurisdiction or ownership.`,
] as const;

/** Legal 5.3, one line per LODES file set used by the tract / block-group zoom (file names from the run's inputs). */
export const FOOTER_LODES_LEGAL = `\u2022 U.S. Census Bureau, "ga_wac_S000_JT00_2024, ga_wac_S000_JT00_2019, ga_rac_S000_JT00_2024, ga_wac_S000_JT02_2024, mi_wac_S000_JT00_2021, mi_wac_S000_JT00_2017, mi_rac_S000_JT00_2021, mi_wac_S000_JT02_2021, wv_wac_S000_JT00_2024, wv_wac_S000_JT00_2019, wv_rac_S000_JT00_2024, wv_wac_S000_JT02_2024," LEHD Origin-Destination Employment Statistics, 8.5, https://lehd.ces.census.gov/data/lodes, accessed ${ACCESSED}. Used for: tract and block-group worker and job counts. LODES is tabulated and modeled administrative data and is subject to nonsampling error. Coverage and vintage differ by state; where a state file is missing or older, that is labeled on the page.`;

/** BUILDER (not in the Legal file; flagged): tract and block-group outlines, modeled on Legal's county-outline bullet. */
// Legal pr21 check (cb1cb183) item 5: name the actual files, as the county bullet does.
export const FOOTER_TRACT_OUTLINES_BUILDER = `\u2022 U.S. Census Bureau, Cartographic Boundary Files, census tracts and block groups, 1:500,000, vintage 2024, https://www2.census.gov/geo/tiger/GENZ2024/shp/ (cb_2024_13_tract_500k.zip, cb_2024_13_bg_500k.zip, cb_2024_26_tract_500k.zip, cb_2024_26_bg_500k.zip, cb_2024_54_tract_500k.zip, cb_2024_54_bg_500k.zip), accessed ${ACCESSED}. Map outlines only. These are generalized boundaries for small-scale thematic mapping. They are not legal land descriptions and are not a determination of jurisdiction or ownership.`;

/** Legal 5.1 OSM bullet, shown only when OSM tiles are on screen (dev fallback). USGS credit is BUILDER text (flagged). */
export const FOOTER_OSM_LEGAL = "\u2022 Map tiles \u00a9 OpenStreetMap contributors, https://www.openstreetmap.org/copyright. OpenStreetMap data is available under the Open Database License.";
export function basemapLine(b: Basemap = BASEMAP): string { return b.id === "osm" ? FOOTER_OSM_LEGAL : `\u2022 ${b.credit}`; }

export const FOOTER_RUN_ID = "Run ID: county-rci-20261201-r02.";

export function footerSourceLines(b: Basemap = BASEMAP): string[] {   // the credit always names the basemap actually on screen
  return [...FOOTER_SOURCES_LEGAL, FOOTER_LODES_LEGAL, FOOTER_TRACT_OUTLINES_BUILDER, basemapLine(b)];
}
