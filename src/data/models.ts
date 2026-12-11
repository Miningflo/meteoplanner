// Model definitions. Verified against api.open-meteo.com on 2026-12-11 (see VALIDATION.md / README).
export type ModelId = 'icon_d2' | 'icon_eu' | 'ecmwf_ifs025' | 'meteofrance_arome_france' | 'knmi_harmonie_arome_europe';

export interface ModelDef {
  id: ModelId;
  label: string;
  /** pressure levels the API returns data for (hPa), surface -> top */
  levels: number[];
  /** levels the provider documents as interpolated (not native) for this model */
  interpolatedLevels: number[];
  /** hours of forecast fetched from the run's initialisation */
  horizonH: number;
  /** path of the run-metadata file on api.open-meteo.com */
  metaPath: string;
  /** provides freezing level, height-level temperatures, convective cloud base/top */
  hasFreezingLevel: boolean;
  hasHeightTemps: boolean;
  hasConvectiveCloud: boolean;
  note: string;
}

export const MODELS: Record<ModelId, ModelDef> = {
  icon_d2: {
    id: 'icon_d2', label: 'ICON-D2 (DWD, 2 km)',
    levels: [1000, 975, 950, 925, 900, 850, 800, 700, 600],
    // Open-Meteo docs: "800, 900 and 925 hPa in ICON D2 are interpolated from neighbouring levels".
    interpolatedLevels: [800, 900, 925],
    horizonH: 48, metaPath: 'dwd_icon_d2_native', hasFreezingLevel: true, hasHeightTemps: true, hasConvectiveCloud: true,
    note: '800/900/925 hPa are interpolated by the provider (per Open-Meteo docs).',
  },
  icon_eu: {
    id: 'icon_eu', label: 'ICON-EU (DWD, 6.5 km)',
    levels: [1000, 975, 950, 925, 900, 850, 800, 700, 600],
    interpolatedLevels: [],
    horizonH: 72, metaPath: 'dwd_icon_eu_native', hasFreezingLevel: true, hasHeightTemps: true, hasConvectiveCloud: false,
    note: 'Open-Meteo does not state which ICON-EU levels are interpolated; none flagged.',
  },
  ecmwf_ifs025: {
    id: 'ecmwf_ifs025', label: 'ECMWF IFS 0.25° (open data)',
    levels: [1000, 925, 850, 700, 600],
    interpolatedLevels: [],
    horizonH: 72, metaPath: 'ecmwf_ifs025', hasFreezingLevel: false, hasHeightTemps: false, hasConvectiveCloud: false,
    note: 'IFS HRES 9 km has no pressure-level data on Open-Meteo; only 5 coarse levels here (no 975/950/900/800).',
  },
  // Probed on api.open-meteo.com 2026-12-11 over EBZW–EBAW: levels below are the ones that return data;
  // run metadata for AROME is served under meteofrance_arome_france0025; forecast horizons from the last non-null hour.
  meteofrance_arome_france: {
    id: 'meteofrance_arome_france', label: 'AROME France (Météo-France)',
    levels: [1000, 950, 925, 900, 850, 800, 700, 600],
    interpolatedLevels: [],
    horizonH: 48, metaPath: 'meteofrance_arome_france0025', hasFreezingLevel: false, hasHeightTemps: false, hasConvectiveCloud: false,
    note: 'No 975 hPa level; no model freezing level (derived from the column). Open-Meteo does not state which levels are interpolated.',
  },
  knmi_harmonie_arome_europe: {
    id: 'knmi_harmonie_arome_europe', label: 'KNMI HARMONIE Europe (5.5 km)',
    levels: [1000, 925, 850, 700],
    interpolatedLevels: [],
    horizonH: 48, metaPath: 'knmi_harmonie_arome_europe', hasFreezingLevel: false, hasHeightTemps: false, hasConvectiveCloud: false,
    note: 'Only 1000/925/850/700 hPa: there is no data above 700 hPa (about 10 000 ft), so the chart is empty above that and levels between are coarse.',
  },
};

export const MODEL_ORDER: ModelId[] = ['icon_d2', 'icon_eu', 'ecmwf_ifs025', 'meteofrance_arome_france', 'knmi_harmonie_arome_europe'];
export const HEIGHT_LEVELS_M = [80, 120, 180];
