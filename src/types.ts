export type LatLng = [number, number]; // [lat, lng] (ordre Leaflet)

export type CultureId =
  | 'orge' | 'riz' | 'haricot' | 'mais' | 'manioc' | 'pomme_de_terre'
  | 'autre' | 'jachere' | 'sol_nu' | 'vegetation' | 'eau' | 'inconnue';

export type Status = 'confirme' | 'a_verifier' | 'non_verifie' | 'verifie_terrain' | 'corrige' | 'incertain' | 'obsolete';
export type DisplayMode = 'general' | 'filtre' | 'comparatif';
export type OthersStyle = 'grise' | 'masque';
export type Role = 'admin' | 'analyste' | 'terrain' | 'lecteur' | 'gestionnaire';
export type Coverage = 'analysee' | 'partielle' | 'non_analysee';
export type AnalysisStatus = 'en_attente' | 'en_cours' | 'terminee' | 'terminee_avertissements' | 'echec';

export interface CultureDef { id: CultureId; label: string; color: string; kind: 'culture' | 'couverture' }

export interface Season {
  id: string; label: string; short: string;
  start: string; end: string; type: 'P' | 'C'; modelVersion: string; note?: string;
}

export interface Region { id: string; name: string; center: LatLng; outline: LatLng[] }

export interface Commune {
  id: string; regionId: string; name: string; code: string;
  center: LatLng; outline: LatLng[];
  coverage: Coverage; imageDate: string | null; cloudCover: number;
}

export interface CropResult {
  seasonId: string;
  culture: CultureId;
  confidence: number;
  probs: Partial<Record<CultureId, number>>;
  status: Status;
  analysisId: string;
  modelVersion: string;
  processedAt: string;
  observedFrom: string;
  observedTo: string;
  correctedBy?: string;
}

/** Point mensuel NDVI de la série Sentinel-2 enregistrée pour une culture. */
export interface VegetationPoint { date: string; ndvi: number | null }

/**
 * Détails de la culture enregistrée en base pour une parcelle (ligne `parcelles`).
 *
 * La parcelle (contour, superficie, identité) est distincte de sa culture : supprimer
 * la culture efface ces champs côté serveur, la parcelle reste sur la carte.
 */
export interface CultureDetail {
  declared: string | null;
  detected: string | null;
  /** Indice de confiance en %, tel que stocké en base (0–100). */
  confidence: number | null;
  verdict: string | null;
  details: string | null;
  ndvi: number | null;
  ndre: number | null;
  evi: number | null;
  savi: number | null;
  ndwi: number | null;
  spectralBands: Record<string, number | null> | null;
  /** `saison` en base : stade ou saison renseigné par le modèle. */
  seasonLabel: string | null;
  growthStage: string | null;
  plantingDate: string | null;
  harvestDate: string | null;
  daysSincePlanting: number | null;
  plantingConfidence: number | null;
  soilType: string | null;
  riskFactors: string[];
  recommendations: string | null;
  ownerName: string | null;
  notes: string | null;
  source: string | null;
  timeSeries: VegetationPoint[];
  agroScore: number | null;
  hybridScore: number | null;
  cnnProbBarley: number | null;
  cnnProbNonBarley: number | null;
  createdAt: string | null;
}

export interface Correction {
  at: string; by: string; seasonId: string;
  from: CultureId; to: CultureId; note: string;
  kind: 'correction' | 'observation';
}

export interface Parcel {
  id: string; communeId: string; regionId: string;
  coords: LatLng[]; centroid: LatLng;
  areaHa: number; detectionConfidence: number; createdAt: string;
  results: Record<string, CropResult>;
  corrections: Correction[];
  /** Marqueur posé uniquement par l’adaptateur des lignes lues depuis Malto. */
  registeredInMalto?: boolean;
  /** `data_source` de la ligne Malto : « Tracé manuel », « Tracé automatique supprimé », … */
  dataSource?: string;
  /** Culture lue en base ; absent si la parcelle n'a pas (ou plus) de culture. */
  cultureDetail?: CultureDetail;
  /** Contour importé depuis un fichier KML, quelle que soit la culture. */
  kmlImported?: boolean;
  /** Blé ou avoine déclaré dans le KML d'origine : toujours classé « Autre culture ». */
  kmlCulture?: 'ble' | 'avoine';
  rejected?: boolean;
}

export interface ParcelView { p: Parcel; r: CropResult }

export interface User {
  id: string; name: string; email: string; role: Role; active: boolean; lastLogin: string;
}

export interface AuditEntry {
  id: string; at: string; userName: string; action: string; object: string;
}

/** Borne GPS nommée, enregistrée en base et affichée sur la carte. */
export interface BorneGps {
  id: string;
  name: string;
  lat: number;
  lng: number;
  createdAt: string;
  updatedAt: string;
}

/** Emplacement mis en évidence après une recherche (borne ou coordonnées GPS). */
export interface SearchedLocation {
  kind: 'borne' | 'coords';
  lat: number;
  lng: number;
  label: string;
  borneId?: string;
}

export interface LogLine { at: string; level: 'info' | 'warn' | 'error'; msg: string }

/** Zone d'une analyse de terrain : emplacement et étendue de la capture. */
export interface AnalysisZone {
  center: LatLng;
  /** Bornes géographiques de la capture ; absentes si la capture a échoué. */
  bounds?: { south: number; west: number; north: number; east: number };
  /** Largeur de la zone capturée, en mètres (0 si inconnue). */
  spanM: number;
  zoom: number;
}

/** Parcelle retenue par une analyse, telle qu'affichée dans l'historique. */
export interface AnalysisParcel {
  id: string; label: string; areaHa: number; center: LatLng;
}

export interface Analysis {
  id: string; zoneLabel: string; regionId?: string; communeId?: string; seasonId: string;
  status: AnalysisStatus; progress: number;
  createdBy: string; createdAt: string; startedAt?: string; finishedAt?: string;
  pipelineVersion: string; scenes: number;
  parcelCount?: number; areaHa?: number;
  warnings: string[]; logs: LogLine[]; cached?: boolean; error?: string;
  /** Zone analysée : renseignée par les analyses de terrain (historique de capture). */
  zone?: AnalysisZone;
  /** Aperçu réduit de la capture d'écran analysée (data URL). */
  captureDataUrl?: string;
  /** Parcelles détectées et enregistrées par cette analyse. */
  detected?: AnalysisParcel[];
}

/**
 * Culture retenue par une recherche automatique (Orge / Autre culture), telle
 * qu'enregistrée dans l'historique dédié de la page « Analyses ».
 *
 * `parcelId` référence la parcelle en base : retirer cette ligne d'historique
 * ne supprime ni la parcelle ni sa culture.
 */
export interface AutomaticSearchCulture {
  parcelId: string;
  /** Identifiant court affiché dans l'historique. */
  label: string;
  areaHa: number;
  culture: 'orge' | 'autre';
  cultureLabel: string;
  /** Confiance du modèle, en %, quand elle est fournie. */
  confidence: number | null;
}

/** Recherche automatique de cultures consignée dans son propre historique. */
export interface AutomaticSearchEntry {
  id: string;
  createdAt: string;
  createdBy: string;
  center: LatLng;
  radiusM: number;
  baseTemperature: number;
  threshold: number;
  periodDays: number;
  /** Parcelles examinées et parcelles effectivement analysées. */
  candidates: number;
  analyzed: number;
  alreadyAnalyzed: number;
  cultures: AutomaticSearchCulture[];
  notice: string | null;
}

export interface Filters {
  cultures: CultureId[];
  mode: DisplayMode;
  othersStyle: OthersStyle;
  regionId: string | null;
  communeId: string | null;
  seasonId: string;
  dateFrom: string;
  dateTo: string;
  areaMin: number;
  areaMax: number;
  confMin: number; // 0..100
  statuses: Status[];
}
