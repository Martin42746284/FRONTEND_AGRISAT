/**
 * Adaptateur Malto → modèle frontend.
 *
 * Malto expose `GET /api/parcelles` : polygones FTW (field boundaries) détectés par
 * segmentation, classés orge / autre culture par un RF Sentinel-2, autour d'Antsirabe :
 *   { id: uuid, label, coordinates: [{lat,lng}], center_lat, center_lng, surface_ha,
 *     culture_declared, culture_detected («Orge» | «Autre culture»), ndvi_percentage,
 *     confidence (0–100, probabilité d'orge), verdict («✅ ORGE CONFIRMÉE — … (xx%)»),
 *     saison («Montaison», stade de croissance), owner_name, notes, created_at, … }
 *
 * Correspondance vers le modèle `Parcel` du frontend (src/types.ts) :
 *   - confidence en % → probabilité 0–1, inversée pour l'ancien libellé «Non-orge» ;
 *   - saison = stade de croissance → rattachée à la saison par défaut (2026-C),
 *     le stade est conservé dans modelVersion («Malto FTW · Montaison») ;
 *   - surface_ha = 0 → recalculée depuis la géométrie du polygone ;
 *   - région/commune déduites par point-in-polygon du référentiel local.
 */
import type { CropResult, CultureDetail, CultureId, LatLng, Parcel, Status, Region, Commune } from '../types';
import { pointInPolygon, ringAreaHa } from '../lib/geometry';
import { normalize } from '../lib/format';
import { statusFromConfidence } from '../lib/parcel-status';
import { request } from './http';
import { DEFAULT_SEASON, SEASON_BY_ID, CURRENT_MODEL } from '../data/constants';

/** Feature GeoJSON renvoyée par `GET /api/zone-parcels` (tracé VHR Delineate Anything). */
export interface MaltoVhrFeature {
  geometry:
    | { type: 'Polygon'; coordinates: number[][][] }
    | { type: 'MultiPolygon'; coordinates: number[][][][] };
  properties: {
    parcel_id?: string;
    confidence?: number;      // % (0–100)
    area_ha?: number;
    distance_m?: number;
    source?: string;          // ex. « JECAM-VHR »
    trace_mode?: string;
    [k: string]: unknown;
  };
}

/** Parcelle brute renvoyée par Malto (champs utilisés uniquement). */
export interface MaltoParcel {
  id: string;
  label?: string | null;
  coordinates?: { lat: number; lng: number }[] | null;
  center_lat?: number | null;
  center_lng?: number | null;
  surface_ha?: number | null;
  culture_declared?: string | null;
  culture_detected?: string | null;
  ndvi_percentage?: number | null;
  ndre?: number | null;
  evi?: number | null;
  savi?: number | null;
  ndwi?: number | null;
  spectral_bands?: Record<string, number | null> | null;
  confidence?: number | null;
  verdict?: string | null;
  details?: string | null;
  saison?: string | null;
  soil_type?: string | null;
  risk_factors?: string[] | null;
  recommendations?: string | null;
  time_series_s2?: { date?: string | null; ndvi?: number | null }[] | null;
  estimated_planting_date?: string | null;
  estimated_harvest_date?: string | null;
  days_since_planting?: number | null;
  growth_stage?: string | null;
  planting_confidence?: number | null;
  agro_score?: number | null;
  hybrid_score?: number | null;
  cnn_prob_barley?: number | null;
  cnn_prob_non_barley?: number | null;
  created_at?: string | null;
  notes?: string | null;
  owner_name?: string | null;
  data_source?: string | null;
  [k: string]: unknown;
}

/** Zones du référentiel (régions + communes) pour déduire l'appartenance. */
export interface MaltoZoneInfo {
  regions: Region[];
  communes: Commune[];
}

/** Correspondance libellés Malto (fr/en) → CultureId frontend. */
const CULTURE_MAP: Record<string, CultureId> = {
  'orge': 'orge', 'barley': 'orge',
  'riz': 'riz', 'rice': 'riz', 'paddy': 'riz',
  'haricot': 'haricot', 'bean': 'haricot', 'haricots': 'haricot',
  'maïs': 'mais', 'mais': 'mais', 'corn': 'mais', 'maize': 'mais',
  'manioc': 'manioc', 'cassava': 'manioc',
  'pomme de terre': 'pomme_de_terre', 'potato': 'pomme_de_terre', 'pdt': 'pomme_de_terre',
  'jachère': 'jachere', 'jachere': 'jachere', 'fallow': 'jachere',
  'sol nu': 'sol_nu', 'sol_nu': 'sol_nu', 'bare': 'sol_nu', 'bare soil': 'sol_nu',
  'végétation': 'vegetation', 'vegetation': 'vegetation',
  'eau': 'eau', 'water': 'eau',
  'unknown': 'inconnue', 'inconnue': 'inconnue',
  // Identifiants de culture : les corrections ont été enregistrées avec l'id
  // (`sol_nu`, `pomme_de_terre`…) par une version antérieure de l'application.
  // Sans ces entrées, une parcelle corrigée « Sol nu » se relisait « Autre culture ».
  'pomme_de_terre': 'pomme_de_terre',
  'autre': 'autre',
  'autre culture': 'autre',
};

/**
 * Culture reconnue depuis un libellé ou un identifiant de culture, ou `null`
 * quand la valeur n'en désigne aucune (ancien « Non-orge », texte libre…).
 */
export function knownCulture(raw: string | null | undefined): CultureId | null {
  if (!raw) return null;
  return CULTURE_MAP[raw.trim().toLowerCase()] ?? null;
}

export function mapCulture(raw: string | null | undefined): CultureId {
  if (!raw) return 'inconnue';
  return knownCulture(raw) ?? 'autre';
}

/** Extrait la probabilité d'orge du verdict Malto, ex. «…probabilité d'orge 54%». */
function orgeProbFromVerdict(verdict: string | null | undefined): number | null {
  if (!verdict) return null;
  const m = verdict.match(/probabilit[ée]\s*d['’]orge\s*(\d+(?:[.,]\d+)?)\s*%/i);
  return m ? Number(m[1].replace(',', '.')) / 100 : null;
}

/**
 * Ancien libellé binaire « Non-orge » encore présent dans des lignes enregistrées
 * avant le renommage : il désigne « Autre culture » et reste lu comme tel.
 */
function isNonOrge(p: MaltoParcel): boolean {
  const raw = (p.culture_detected ?? '').toLowerCase();
  return raw.includes('non-orge') || raw.includes('non orge');
}

/**
 * Confiance du classement, 0-1.
 *
 *  - culture_detected absent → parcelle non encore classée : confiance 0.
 *  - `confidence` Malto est la certitude de la classe retenue (0–100) : elle est
 *    reprise telle quelle. Pour les anciennes lignes « Non-orge », elle portait
 *    la probabilité de non-orge et doit être inversée.
 *  - sans `confidence`, la probabilité d'orge du verdict est utilisée et
 *    inversée pour « Autre culture » (c'est alors la certitude de cette classe).
 */
function mapConfidence(p: MaltoParcel): number {
  const declared = (p.culture_detected ?? '').trim() !== '';
  if (!declared) return 0.05; // non encore classifiée
  const legacyNonOrge = isNonOrge(p) || (p.verdict ?? '').toLowerCase().includes('non-orge');
  const otherCulture = legacyNonOrge || mapCulture(p.culture_detected) === 'autre';
  let conf: number | null = p.confidence ?? null;
  if (conf != null) {
    if (conf > 1) conf /= 100; // % → probabilité
    if (legacyNonOrge) conf = 1 - conf;
  } else {
    const orgeProb = orgeProbFromVerdict(p.verdict);
    conf = orgeProb == null
      ? (p.ndvi_percentage != null ? p.ndvi_percentage / 100 : 0.5)
      : (otherCulture ? 1 - orgeProb : orgeProb);
  }
  return Math.min(0.99, Math.max(0.05, conf));
}
  
/**
 * Statut dérivé : verdict Malto → workflow frontal.
 *
 * Les statuts manuels (vérifié terrain, corrigé, obsolète) restent prioritaires.
 * Pour une parcelle d'orge, le statut suit ensuite la confiance affichée :
 * 60 % ou plus → « Confirmé », moins de 60 % → « À vérifier ».
 */
function mapStatus(p: MaltoParcel, conf: number, culture: CultureId): Status {
  const v = (p.verdict ?? '').toLowerCase();
  if (v.includes('validé') || v.includes('valide') || v.includes('terrain')) return 'verifie_terrain';
  if (v.includes('corrig')) return 'corrige';
  if (v.includes('obsol')) return 'obsolete';
  return statusFromConfidence(culture, conf);
}

/** Saison : id connu → tel quel ; sinon (ex. stade «Montaison») saison par défaut. */
function mapSeason(raw: string | null | undefined): { id: string; stage: string } {
  const s = raw?.trim() ?? '';
  if (s && SEASON_BY_ID[s]) return { id: s, stage: s };
  return { id: DEFAULT_SEASON, stage: s };
}

/**
 * Culture blé/avoine déclarée dans le KML d'origine.
 *
 * Le marqueur est écrit dans `notes` par l'import KML et survit à la suppression
 * de la culture : ces parcelles restent toujours analysées « Autre culture ».
 */
function kmlCultureFromNotes(notes: string | null | undefined): 'ble' | 'avoine' | undefined {
  const marker = notes?.match(/culture d['’]origine\s*\(kml\)\s*:\s*([^.;\n]+)/i);
  if (!marker) return undefined;
  const label = normalize(marker[1]);
  if (/\bavoine\b/.test(label)) return 'avoine';
  if (/\bble\b/.test(label)) return 'ble';
  return undefined;
}

/**
 * Contour importé depuis un fichier KML.
 *
 * L'import écrit `data_source = « Import KML »` et un préfixe « Import KML — … »
 * dans `notes`. Une réanalyse peut changer `data_source` : le préfixe de `notes`,
 * lui, est conservé, ce qui permet de reconnaître la parcelle et de la tracer en
 * rouge quelle que soit sa culture.
 */
function kmlImportedFrom(p: MaltoParcel): boolean {
  if ((p.data_source ?? '').trim().toLowerCase() === 'import kml') return true;
  return /import\s+kml/i.test(p.notes ?? '');
}

/** Culture blé du KML Tritriva avant exécution de son classement automatique. */
function isUnanalyzedTritrivaWheat(p: MaltoParcel): boolean {
  return /import\s+kml\s+[—–-]\s*tritriva_project\.kml\s+[—–-]/i.test(p.notes ?? '')
    && kmlCultureFromNotes(p.notes) === 'ble'
    && !/Classement automatique KML — blé confirmé par règle métier\./i.test(p.notes ?? '')
}

/** Libellés de « culture déclarée » qui ne décrivent pas une culture réelle. */
const EMPTY_CULTURE_LABELS = new Set(['', 'inconnue', 'inconnu', 'unknown', 'non déterminé', 'non determine', 'n/a']);

/**
 * Détails de la culture enregistrée en base, ou `undefined` si la ligne ne décrit
 * aucune culture (contour manuel non classé, culture supprimée…).
 *
 * Un simple tracé manuel (`culture_declared = « Inconnue »`, aucun indice) n'a pas
 * de culture : cliquer dessus doit montrer la parcelle, pas une fiche culture vide.
 *
 * Un contour importé d'un fichier KML n'a pas non plus de culture : la culture
 * lisible dans le nom du repère n'est pas un résultat et n'est donc jamais
 * affichée avant l'analyse. Le blé et l'avoine sont seulement mémorisés dans
 * `notes` ; leur fiche apparaîtra quand l'analyse les classera « Autre culture ».
 */
export function mapCultureDetail(p: MaltoParcel): CultureDetail | undefined {
  if (isUnanalyzedTritrivaWheat(p)) return undefined;
  const detected = p.culture_detected?.trim() || null;
  const declared = kmlImportedFrom(p) ? null : p.culture_declared?.trim() || null;
  const declaredCulture = declared && !EMPTY_CULTURE_LABELS.has(declared.toLowerCase()) ? declared : null;
  // Un tracé manuel porte un verdict de contour (« à vérifier sur le terrain »)
  // mais aucun résultat de culture : le verdict seul n'en fait pas une culture.
  const hasCulture = Boolean(
    detected || declaredCulture || p.ndvi_percentage != null || p.confidence != null,
  );
  if (!hasCulture) return undefined;

  const timeSeries = (p.time_series_s2 ?? []).flatMap((point) => {
    const date = typeof point?.date === 'string' ? point.date.trim() : '';
    if (!date) return [];
    return [{ date, ndvi: typeof point.ndvi === 'number' ? point.ndvi : null }];
  });

  return {
    declared: declaredCulture,
    detected,
    confidence: p.confidence ?? null,
    verdict: p.verdict ?? null,
    details: p.details ?? null,
    ndvi: p.ndvi_percentage ?? null,
    ndre: p.ndre ?? null,
    evi: p.evi ?? null,
    savi: p.savi ?? null,
    ndwi: p.ndwi ?? null,
    spectralBands: p.spectral_bands ?? null,
    seasonLabel: p.saison ?? null,
    growthStage: p.growth_stage ?? null,
    plantingDate: p.estimated_planting_date ?? null,
    harvestDate: p.estimated_harvest_date ?? null,
    daysSincePlanting: p.days_since_planting ?? null,
    plantingConfidence: p.planting_confidence ?? null,
    soilType: p.soil_type ?? null,
    riskFactors: p.risk_factors ?? [],
    recommendations: p.recommendations ?? null,
    ownerName: p.owner_name ?? null,
    notes: p.notes ?? null,
    source: p.data_source ?? null,
    timeSeries,
    agroScore: p.agro_score ?? null,
    hybridScore: p.hybrid_score ?? null,
    cnnProbBarley: p.cnn_prob_barley ?? null,
    cnnProbNonBarley: p.cnn_prob_non_barley ?? null,
    createdAt: p.created_at ?? null,
  };
}

/** Traduit un lot de parcelles Malto vers les Parcel du frontend. */
export function maltoToFrontend(parcels: MaltoParcel[], zones?: MaltoZoneInfo): Parcel[] {
  return parcels
    .filter((p) => Array.isArray(p.coordinates) && p.coordinates.length >= 3)
    .map((p) => {
      const coords: LatLng[] = (p.coordinates ?? []).map((c) => [c.lat, c.lng] as LatLng);
      const centroid: LatLng =
        p.center_lat != null && p.center_lng != null
          ? [p.center_lat, p.center_lng]
          : avgPoint(coords);

      const season = mapSeason(p.saison);
      const pendingTritrivaWheat = isUnanalyzedTritrivaWheat(p);
      const detected = pendingTritrivaWheat ? '' : (p.culture_detected ?? '').trim();
      const verdict = (p.verdict ?? '').toLowerCase();
      // La classe *analysée* fait foi : libellé (« Orge », « Autre culture », « Riz »)
      // ou identifiant (`sol_nu`, `pomme_de_terre`). Le classifieur binaire ne sert
      // que lorsque la valeur stockée est l'ancien statut « Non-orge ». Une culture
      // seulement déclarée (repère KML) n'est pas un résultat : la parcelle reste
      // « inconnue » tant que le modèle ne l'a pas analysée.
      const culture: CultureId = pendingTritrivaWheat ? 'inconnue' :
        knownCulture(detected)
        ?? (detected
          ? (isNonOrge(p) ? 'autre' : 'orge')
          : verdict.includes('non-orge') || verdict.includes('non orge')
            ? 'autre'
            : 'inconnue');
      const conf = pendingTritrivaWheat ? 0 : mapConfidence(p);
      const processedAt = p.created_at || new Date().toISOString();

      const result: CropResult = {
        seasonId: season.id,
        culture,
        confidence: conf,
        probs: { [culture]: conf } as Partial<Record<CultureId, number>>,
        status: mapStatus(p, conf, culture),
        analysisId: `MALTO-${p.id.slice(0, 8)}`,
        modelVersion: `Malto FTW${season.stage !== season.id ? ` · ${season.stage}` : ''} (RF ${CURRENT_MODEL.includes('RF') ? CURRENT_MODEL : ''})`.trim(),
        processedAt,
        observedFrom: processedAt.slice(0, 10),
        observedTo: processedAt.slice(0, 10),
      };

      // Région/commune déduites du centroïde via le référentiel fourni.
      let regionId = '';
      let communeId = '';
      if (zones) {
        regionId = zones.regions.find((r) => pointInPolygon(centroid, r.outline))?.id ?? '';
        communeId = zones.communes.find((c) => pointInPolygon(centroid, c.outline))?.id ?? '';
      }

      const areaHa = p.surface_ha && p.surface_ha > 0 ? p.surface_ha : ringAreaHa(coords);

      return {
        id: p.id,
        registeredInMalto: true,
        communeId,
        regionId,
        coords,
        centroid,
        areaHa,
        detectionConfidence: conf,
        createdAt: processedAt,
        results: { [season.id]: result },
        corrections: [],
        dataSource: p.data_source ?? undefined,
        kmlImported: kmlImportedFrom(p),
        kmlCulture: kmlCultureFromNotes(p.notes),
        cultureDetail: pendingTritrivaWheat ? undefined : mapCultureDetail(p),
        rejected: false,
      };
    });
}

/** Moyenne arithmétique des sommets (fallback si center_* absent). */
function avgPoint(coords: LatLng[]): LatLng {
  if (!coords.length) return [0, 0];
  let x = 0;
  let y = 0;
  for (const [a, b] of coords) {
    x += a;
    y += b;
  }
  return [x / coords.length, y / coords.length];
}

/**
 * Convertit les features GeoJSON de `GET /api/zone-parcels` (464 parcelles VHR
 * tracées sur image ~1,2 m autour d'Antsirabe) vers le modèle frontend.
 * Ces parcelles n'ont pas encore de classification de culture → inconnues,
 * statut « incertain » (non classé), confiance = confidence/100 du tracé.
 */
export function maltoVhrToFrontend(
  features: MaltoVhrFeature[],
  zones?: MaltoZoneInfo,
  idPrefix = '',
): Parcel[] {
  return features
    .map((f) => {
      // GeoJSON Polygon: [[[lng,lat],…]] ; MultiPolygon: [[[[lng,lat],…],…]] —
      // on prend le plus grand anneau (celui qui a le plus de sommets).
      let ring: number[][] = [];
      if (f.geometry?.type === 'Polygon') {
        ring = (f.geometry.coordinates as number[][][])[0] ?? [];
      } else if (f.geometry?.type === 'MultiPolygon') {
        const polygons = f.geometry.coordinates as unknown as number[][][][];
        ring = polygons.flat().reduce((best, r) => (r.length > best.length ? r : best), [] as number[][]);
      }
      const coords: LatLng[] = ring.map(([lng, lat]) => [lat, lng] as LatLng);
      if (coords.length < 3) return null;
      const centroid = avgPoint(coords);

      const rawConf = f.properties.confidence != null ? f.properties.confidence : 50;
      const conf = Math.min(0.99, Math.max(0.01, rawConf > 1 ? rawConf / 100 : rawConf));
      const processedAt = new Date().toISOString();

      const result: CropResult = {
        seasonId: DEFAULT_SEASON,
        culture: 'inconnue', // pas de classification de culture sur les tracés VHR
        confidence: conf,
        probs: { inconnue: conf } as Partial<Record<CultureId, number>>,
        status: 'incertain', // équiv. « non classé » (contours pointillés, REC-09)
        analysisId: 'MALTO-VHR',
        modelVersion: `Delineate Anything${f.properties.source ? ` · ${f.properties.source}` : ''}`,
        processedAt,
        observedFrom: processedAt.slice(0, 10),
        observedTo: processedAt.slice(0, 10),
      };

      let regionId = '';
      let communeId = '';
      if (zones) {
        regionId = zones.regions.find((r) => pointInPolygon(centroid, r.outline))?.id ?? '';
        communeId = zones.communes.find((c) => pointInPolygon(centroid, c.outline))?.id ?? '';
      }

      const p: Parcel = {
        // Le modèle redémarre sa numérotation (VHR-0001, …) à chaque requête.
        // Préfixer avec la tuile empêche le store de confondre deux parcelles distinctes.
        id: f.properties.parcel_id
          ? `${idPrefix ? `${idPrefix}-` : ''}${f.properties.parcel_id}`
          : `${idPrefix ? `${idPrefix}-` : 'VHR-'}${Math.random().toString(36).slice(2, 10)}`,
        communeId,
        regionId,
        coords,
        centroid,
        areaHa: f.properties.area_ha ?? ringAreaHa(coords),
        detectionConfidence: conf,
        createdAt: processedAt,
        results: { [DEFAULT_SEASON]: result },
        corrections: [],
        rejected: false,
      };
      return p;
    })
    .filter((p) => p !== null);
}

/** Charge les parcelles VHR autour d'un point (route /api/zone-parcels de Malto). */
export async function fetchMaltoVhrParcels(
  lat: number, lon: number, radiusDeg: number, zones?: MaltoZoneInfo,
): Promise<Parcel[]> {
  const radiusM = Math.min(1000, Math.round(radiusDeg * 111_000)); // plafonné à 1 km (limite du service de tracage)
  const body = await request<{ geojson?: { features?: MaltoVhrFeature[] } }>(
    `/api/zone-parcels?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}&radius_m=${radiusM}`,
    {},
    300_000, // tracé VHR possible : plusieurs minutes si la zone n'est pas précalculée
  );
  return maltoVhrToFrontend(body.geojson?.features ?? [], zones);
}
