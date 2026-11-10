/**
 * Couche « API » — backend Malto (FastAPI + Neon PostgreSQL).
 *
 * Bootstrap : 100 % données réelles (parcelles FTW + tracés VHR) via realBootstrap.
 * Aucune donnée fictive n'est utilisée à la place des données de la base.
 *
 * Routes Malto utilisées :
 *   bootstrap()       → GET /api/parcelles + GET /api/zone-parcels (parcelles réelles)
 *   analyzeParcel()  → POST /api/parcelles/analyze (analyse d'une seule parcelle)
 *   createExport(f)   → simulation locale (route absente côté Malto)
 *   reportParcel(...) → simulation locale (route absente côté Malto)
 *
 * Configuration (fichier .env à la racine, cf. .env.example) :
 *   VITE_MALTO_API_URL=http://localhost:3001   ← sans slash final
 */
import type { Analysis, AuditEntry, BorneGps, Commune, Parcel, Region, User } from '../types';
import { request, API_BASE } from './http';
import { bootstrapReal } from './realBootstrap';
import type { MaltoParcel } from './maltoAdapter';
import type { RejectedParcel } from '../lib/rejections';

/** Réponse du bootstrap pour le store (mêmes champs que l'ancien FakeDb). */
export interface BootstrapDb {
  regions: Region[];
  communes: Commune[];
  parcels: Parcel[];
  rejectedParcels: RejectedParcel[];
  analyses: Analysis[];
  users: User[];
  audit: AuditEntry[];
}

export const maltoConfigured = () => API_BASE.length > 0;export interface ExportJob { id: string; url: string }

/**
 * Modèles IA réellement déployés côté Malto (GET /api/modeles).
 * `classification_orge` : pipeline RF sklearn (projet modele_orge, métriques du
 * jeu de test indépendant) ; `delimitation_vhr` : état du service de tracage VHR.
 */
export interface DeployedModels {
  classification_orge: {
    nom: string; type: string; fichier: string; present: boolean;
    statut: 'pret' | 'fichier absent' | 'indisponible';
    modifie_le?: string;
    metriques?: {
      seuil: number; accuracy: number; precision_orge: number; rappel_orge: number;
      precision_non_orge: number; rappel_non_orge: number; f1_orge: number;
      roc_auc: number; pr_auc: number; tn: number; fp: number; fn: number; tp: number;
    };
    entrainement?: {
      n_features: number; n_lignes: number; n_splits: number; anti_leakage_ok: boolean;
      meilleurs_parametres: Record<string, string | number | null>;
    };
  };
  delimitation_vhr: {
    nom: string; type: string; service: string;
    statut: 'pret' | 'injoignable' | 'erreur';
    modele_charge?: string;
    modele_present?: boolean;
    modes?: string[];
  };
}

/** Payload PATCH /api/parcelles/{id} — correction humaine d'une parcelle. */
export interface ParcelUpdate {
  culture_detected?: string;
  confidence?: number; // 0–100
  verdict?: string;
  details?: string;
  saison?: string;
}

/**
 * Payload PATCH /api/parcelles/{id} — nouveau contour d'une parcelle.
 *
 * Une scission manuelle conserve sa ligne en base pour la partie qui garde
 * l'identité de la parcelle ; le contour, le centre et la superficie la suivent.
 */
export interface ParcelGeometryUpdate {
  coordinates: Array<{ lat: number; lng: number }>;
  center_lat: number;
  center_lng: number;
  surface_ha: number;
}

/** Création d'une entrée d'audit (journal des actions utilisateurs). */
export interface AuditEntryCreate {
  user_name: string;
  action: string; // ex. 'correction', 'rejet', 'observation', 'connexion'
  object: string;   // ex. 'Parcelle <id>', 'Session analyste'
}

/** Entrée d'audit renvoyée par l'API. */
export interface AuditEntryDto {
  id: string;
  at: string;
  user_name: string;
  action: string;
  object: string;
}

/** Payload POST /api/analyze — schéma Malto AnalyzeSimpleRequest (champs requis : latitude, longitude, radius en m). */
export interface AnalyzeSimplePayload {
  latitude: number;
  longitude: number;
  radius: number;
  confidence_threshold?: number;
  min_area_ha?: number;
  base_temperature?: number;
  threshold?: number;
  period_days?: number;
  traced_parcels?: unknown[];
}

/** Payload POST /api/detect-parcels — schéma Malto AutomaticDetectionRequest (GDD obligatoire). */
export interface DetectParcelsPayload {
  lat: number;
  lng: number;
  radiusKm: number;
  baseTemperature: number;
  threshold: number;
  periodDays: number;
  tracedParcels?: unknown[];
}

export interface AutomaticDetectionParcel {
  id: string;
  coordinates: Array<{ lat: number; lng: number }>;
  center: { lat: number; lng: number };
  tags: Record<string, string>;
  analysis: {
    is_barley?: boolean;
    barley_presence?: 'confirmed' | 'probable' | 'none';
    culture_detected?: string;
    verdict?: string;
    confidence?: number;
    percentage?: number;
    s2_prob_barley?: number | null;
    rf_prob_barley?: number | null;
    rf_threshold?: number | null;
    rf_available?: boolean;
    cnn_prob_barley?: number | null;
    cnn_prob_non_barley?: number | null;
    cnn_available?: boolean;
    evi?: number | null;
    savi?: number | null;
    ndwi?: number | null;
    agro_score?: number | null;
    agro_details?: string;
    hybrid_score?: number | null;
    saison?: string | null;
    soil_type?: string | null;
    risk_factors?: string[];
    recommendations?: string | null;
    anomaly_level?: string;
    data_source?: string;
    radar_analysis?: string | null;
    spectral_analysis?: string | null;
    details?: string;
    estimated_planting_date?: string | null;
    estimated_harvest_date?: string | null;
    days_since_planting?: number | null;
    growth_stage?: string | null;
    planting_confidence?: number | null;
    warnings?: string[];
    gdd_cumulative?: number;
    gdd_threshold?: number;
    gdd_base_temperature?: number;
    gdd_start_date?: string | null;
    gdd_end_date?: string | null;
    gdd_detected?: boolean;
    gdd_error?: string | null;
    detected_segments?: Array<{ coordinates: Array<{ lat: number; lng: number }>; confidence: number; area_ha: number }>;
    [key: string]: unknown;
  } | null;
  analysis_error: string | null;
}

export interface AutomaticDetectionResult {
  center: { lat: number; lng: number };
  radius_km: number;
  base_temperature: number;
  threshold: number;
  period_days: number;
  candidates_found: number;
  analyzed_count: number;
  /** Candidats ignorés car déjà analysés et enregistrés en base. */
  already_analyzed_count?: number;
  parcels: AutomaticDetectionParcel[];
  notice: string | null;
}

/** Feature GeoJSON renvoyée par POST /api/analyze avec traced_parcels (classification orge). */
export interface AnalyzeSimpleFeature {
  geometry?: { type?: string; coordinates?: number[][][] };
  properties?: {
    class?: string;            // « ORGE »
    confidence?: number;       // 0–100
    areaHa?: number;
    meanNDVI?: number | null;
    meanNDRE?: number | null;
    imageDate?: string | null;
    barleyPresence?: 'confirmed' | 'probable';
    [k: string]: unknown;
  };
}

export interface AnalyzeSimpleResult {
  analysisId?: string | null;
  analysisDate?: string;
  imageDate?: string;
  imageAgeDays?: number;
  cloudPercentage?: number;
  confidenceThreshold?: number;
  minAreaHa?: number;
  candidatesFound?: number;
  candidatesClassified?: number;
  parcels?: unknown[];
  features?: AnalyzeSimpleFeature[];
  warnings?: string[];
  [k: string]: unknown;
}

/** Payload POST /api/zone-parcels — schéma Malto ZoneParcelsRequest (champs requis : latitude, longitude). */
export interface ZoneParcelsPayload {
  latitude: number;
  longitude: number;
  radius_m?: number;
  min_confidence?: number;
  min_area_ha?: number;
  mode?: 'simple' | 'mix';
}

export interface ZoneParcelsResult {
  geojson?: { type?: string; features?: unknown[] };
  summary?: {
    n_parcels?: number;
    area_ha_total?: number;
    truncated?: boolean;
    by_size?: { range: string; n_parcels: number }[];
    quality?: Record<string, unknown>;
    [k: string]: unknown;
  };
  attribution?: string;
  warnings?: string[];
  [k: string]: unknown;
}

/** Palier réel de la capture / détection, relayé par le flux NDJSON. */
export interface GeminiParcelsProgress {
  percent: number;
  label: string;
}

/** Payload POST /api/gemini-parcels — capture satellite + détection des parcelles. */
export interface GeminiParcelsPayload {
  latitude: number;
  longitude: number;
  /** Largeur de la zone capturée, en mètres (100 m par défaut). */
  span_m?: number;
  /**
   * Largeur d'une tuile de la mosaïque, en mètres (20 m par défaut). Quand elle
   * est inférieure à `span_m`, la capture est assemblée à partir de plusieurs
   * tuiles pour conserver le détail métrique sur une zone plus large.
   */
  tile_span_m?: number;
  /** Zoom imposé au lieu du zoom calculé pour `span_m`. */
  zoom?: number;
  /** `false` : renvoie les contours sans les enregistrer (aperçu). */
  persist?: boolean;
  /** Largeur en pixels de la vue écran visible à capturer. */
  viewport_width?: number;
  /** Hauteur en pixels de la vue écran visible à capturer. */
  viewport_height?: number;
  /** Coordonnées géographiques de la zone écran visible. */
  bounds?: { south: number; west: number; north: number; east: number };
}

export interface GeminiCapture {
  center: { lat: number; lng: number };
  zoom: number;
  span_m: number;
  size_px: number;
  /** Nombre de tuiles par côté (1 = capture simple, 5 = mosaïque 5×5). */
  tiles: number;
  /** Largeur d'une tuile de la mosaïque, en mètres. */
  tile_span_m: number;
  /** Prétraitement appliqué avant l'analyse : off, light ou strong. */
  enhancement?: 'off' | 'light' | 'strong' | string;
  bounds: { south: number; west: number; north: number; east: number };
  /** Image satellite capturée, en data URL PNG. */
  image_data_url: string;
}

/** Parcelle déjà en base jugée identique à un contour détecté (aucune ligne créée). */
export interface GeminiExistingParcel {
  id: string;
  label: string | null;
  surface_ha: number | null;
}

export interface GeminiParcelsResult {
  capture: GeminiCapture;
  /** Lignes `parcelles` enregistrées (ou aperçu si `persist=false`). */
  parcels: MaltoParcel[];
  existing: GeminiExistingParcel[];
  summary: {
    detected: number;
    valid: number;
    created: number;
    duplicates: number;
    rejected: number;
  };
  warnings: string[];
}

export interface CreateMaltoParcelPayload {
  label: string;
  coordinates: Array<{ lat: number; lng: number }>;
  center_lat: number;
  center_lng: number;
  surface_ha: number;
  culture_declared: string;
  culture_detected: string | null;
  ndvi_percentage: number | null;
  ndre: number | null;
  spectral_bands: Record<string, number | null> | null;
  confidence: number | null;
  verdict: string;
  details: string;
  saison: string | null;
  soil_type: string | null;
  risk_factors: string[];
  recommendations: string | null;
  data_source: string;
  owner_name: string;
  notes: string;
  time_series_s2: unknown[];
  time_series_s1: unknown[];
  time_series_rain: unknown[];
  estimated_planting_date: string | null;
  estimated_harvest_date: string | null;
  days_since_planting: number | null;
  growth_stage: string | null;
  planting_confidence: number | null;
  evi: number | null;
  savi: number | null;
  ndwi: number | null;
  agro_score: number | null;
  hybrid_score: number | null;
  cnn_prob_barley: number | null;
  cnn_prob_non_barley: number | null;
}

/** Payload POST /api/parcelles/analyze — analyse d'une seule parcelle. */
export interface AnalyzeParcelPayload {
  lat: number;
  lng: number;
  zoom?: number;
  /** Contour de la parcelle : seule geometrie analysée, jamais les parcelles voisines. */
  polygon: Array<{ lat: number; lng: number }>;
  /** Identifiant de la ligne `parcelles` à mettre à jour (absent : contour pas encore en base). */
  parcelId?: string | null;
  /** Relance explicite : remplace les données d'une parcelle déjà analysée. */
  force?: boolean;
}

export interface AnalyzeParcelResult {
  /** Résultat brut de l'analyse satellite (indices, verdict, séries temporelles…). */
  analysis: Record<string, unknown>;
  /** Ligne `parcelles` enregistrée (créée ou mise à jour). */
  parcelle: MaltoParcel;
  /** Vrai si la ligne n'existait pas encore et vient d'être créée. */
  created: boolean;
  /** Vrai si la parcelle avait déjà été analysée (données conservées). */
  already_analyzed: boolean;
}

/** Réponse brute de l'API bornes GPS (colonnes snake_case de la base). */
interface BorneGpsDto {
  id: string;
  name: string;
  lat: number;
  lng: number;
  created_at: string;
  updated_at: string;
}

export interface CreateBorneGpsPayload {
  name: string;
  lat: number;
  lng: number;
}

function toBorneGps(dto: BorneGpsDto): BorneGps {
  return {
    id: dto.id,
    name: dto.name,
    lat: dto.lat,
    lng: dto.lng,
    createdAt: dto.created_at,
    updatedAt: dto.updated_at,
  };
}

export const api = {
  /**
   * Charge les données réelles de la base au démarrage (aucune donnée fictive).
   *
   * L'échec est propagé : une base momentanément indisponible ne doit pas ressembler
   * à une base vide (carte sans parcelle, compteurs à zéro). L'appelant affiche
   * l'erreur et propose de réessayer.
   */
  async bootstrap(): Promise<BootstrapDb> {
    return bootstrapReal();
  },

  /** Malto n'expose pas encore de route d'export — simulation locale conservée. */
  async createExport(format: string): Promise<ExportJob> {
    if (maltoConfigured()) {
      try {
        // Si Malto ajoute POST /api/exports un jour, ce chemin sera utilisé.
        return await request<ExportJob>('/api/exports', { method: 'POST', body: JSON.stringify({ format }) });
      } catch (err) {
        console.warn('[AgriSat] Export via Malto indisponible, simulation locale :', err);
      }
    }
    await wait(EXPORT_FALLBACK_MS);
    return { id: `EX-${Date.now().toString(36).toUpperCase()}`, url: '' };
  },
  /** Inventaire des modèles IA réellement déployés (RF orge + délimitation VHR). */
  async getDeployedModels(): Promise<DeployedModels> {
    return request<DeployedModels>('/api/modeles');
  },

  /** Analyse simple (modèles IA Malto : classification RF orge + traitement Sentinel-2). */
  async analyzeSimple(payload: AnalyzeSimplePayload): Promise<AnalyzeSimpleResult> {
    return request<AnalyzeSimpleResult>('/api/analyze', {
      method: 'POST',
      body: JSON.stringify(payload),
    }, ANALYZE_TIMEOUT_MS);
  },

  /** Détection automatique de parcelles (GDD + base parcelles). */
  async detectParcels(
    payload: DetectParcelsPayload,
    signal?: AbortSignal,
  ): Promise<AutomaticDetectionResult> {
    return request<AutomaticDetectionResult>('/api/detect-parcels', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal: signal ?? null,
    }, DETECT_PARCELS_TIMEOUT_MS);
  },

  /**
   * Analyse **une seule** parcelle (bouton « Analyser » de la fiche parcel).
   *
   * Le contour transmis est le seul objet analysé : les parcelles voisines ne sont
   * ni cherchées ni modifiées. Le résultat est enregistré en base ; une parcelle
   * déjà analysée conserve ses données (le serveur répond 409) sauf si
   * `force` est demandé (relance explicite de l'utilisateur).
   */
  async analyzeParcel(payload: AnalyzeParcelPayload, signal?: AbortSignal): Promise<AnalyzeParcelResult> {
    return request<AnalyzeParcelResult>('/api/parcelles/analyze', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal: signal ?? null,
    }, ANALYZE_PARCEL_TIMEOUT_MS);
  },

  /**
   * Capture une image satellite (~100 m) autour d'un point, la fait analyser par
   * Gemini puis enregistre les parcelles détectées. Les contours déjà présents en
   * base ne sont pas dupliqués.
   */
  async geminiParcels(payload: GeminiParcelsPayload, signal?: AbortSignal): Promise<GeminiParcelsResult> {
    return request<GeminiParcelsResult>('/api/gemini-parcels', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal: signal ?? null,
    }, GEMINI_PARCELS_TIMEOUT_MS);
  },

  /**
   * Même détection que `geminiParcels`, mais en flux NDJSON : chaque palier
   * transmis par le backend correspond à un travail réellement terminé
   * (tuiles téléchargées, fenêtres Gemini, écriture en base).
   */
  async geminiParcelsStream(
    payload: GeminiParcelsPayload,
    onProgress: (progress: GeminiParcelsProgress) => void,
    signal?: AbortSignal,
  ): Promise<GeminiParcelsResult> {
    const ctrl = new AbortController();
    const external = signal ?? null;
    const onAbort = () => ctrl.abort();
    if (external?.aborted) ctrl.abort();
    else external?.addEventListener('abort', onAbort);
    let timeoutKind: 'total' | 'idle' | null = null;
    const timer = setTimeout(() => {
      timeoutKind = 'total';
      ctrl.abort();
    }, GEMINI_PARCELS_TIMEOUT_MS);
    let idleTimer = setTimeout(() => {
      timeoutKind = 'idle';
      ctrl.abort();
    }, GEMINI_PARCELS_IDLE_TIMEOUT_MS);
    const resetIdleTimer = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        timeoutKind = 'idle';
        ctrl.abort();
      }, GEMINI_PARCELS_IDLE_TIMEOUT_MS);
    };

    try {
      const res = await fetch(`${API_BASE}/api/gemini-parcels/stream`, {
        method: 'POST',
        headers: {
          Accept: 'application/x-ndjson',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        const detail = await res.json().catch(() => null);
        const reason = detail?.detail ?? detail?.error;
        throw new Error(`Malto ${res.status} ${res.statusText}${reason ? ` — ${reason}` : ''}`);
      }
      if (!res.body) throw new Error('Flux de progression indisponible sur ce navigateur.');

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let result: GeminiParcelsResult | null = null;

      const handleLine = (raw: string) => {
        if (!raw.trim()) return;
        const event = JSON.parse(raw) as
          | { type: 'progress'; percent: number; label: string }
          | { type: 'result'; result: GeminiParcelsResult }
          | { type: 'error'; error: string };
        if (event.type === 'progress') {
          onProgress({ percent: event.percent, label: event.label });
        } else if (event.type === 'result') {
          result = event.result;
        } else {
          throw new Error(`Malto — ${event.error}`);
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        resetIdleTimer();
        buffer += decoder.decode(value, { stream: true });
        let newline = buffer.indexOf('\n');
        while (newline >= 0) {
          handleLine(buffer.slice(0, newline));
          buffer = buffer.slice(newline + 1);
          newline = buffer.indexOf('\n');
        }
      }
      handleLine(buffer);

      if (!result) throw new Error('Le serveur n’a pas renvoyé le résultat de la détection.');
      return result;
    } catch (err) {
      if (external?.aborted) throw new Error('Requête annulée : /api/gemini-parcels/stream');
      if (err instanceof DOMException && err.name === 'AbortError') {
        if (timeoutKind === 'idle') {
          throw new Error(`Malto — aucune progression reçue depuis ${GEMINI_PARCELS_IDLE_TIMEOUT_MS / 60_000} min sur /api/gemini-parcels/stream.`);
        }
        throw new Error(`Malto — durée maximale dépassée sur /api/gemini-parcels/stream (${GEMINI_PARCELS_TIMEOUT_MS / 60_000} min).`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
      clearTimeout(idleTimer);
      external?.removeEventListener('abort', onAbort);
    }
  },

  /**
   * Tracés VHR (modèle Delineate Anything JECAM) — délimitation automatique de parcelles.
   * `signal` permet d'annuler la requête (démontage, changement de zone).
   */
  async zoneParcels(payload: ZoneParcelsPayload, signal?: AbortSignal): Promise<ZoneParcelsResult> {
    return request<ZoneParcelsResult>('/api/zone-parcels', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal: signal ?? null,
    }, ZONE_PARCELS_TIMEOUT_MS);
  },

    /** Liste les bornes GPS enregistrées (filtre optionnel par nom). */
    async listBornesGps(query?: string): Promise<BorneGps[]> {
      const suffix = query?.trim() ? `?q=${encodeURIComponent(query.trim())}` : '';
      const rows = await request<BorneGpsDto[]>(`/api/bornes-gps${suffix}`, {}, 30_000);
      return rows.map(toBorneGps);
    },

    /** Enregistre une nouvelle borne GPS. */
    async createBorneGps(payload: CreateBorneGpsPayload): Promise<BorneGps> {
      const row = await request<BorneGpsDto>('/api/bornes-gps', {
        method: 'POST',
        body: JSON.stringify(payload),
      }, 30_000);
      return toBorneGps(row);
    },

    /** Renomme une borne GPS existante. */
    async renameBorneGps(id: string, name: string): Promise<BorneGps> {
      const row = await request<BorneGpsDto>(`/api/bornes-gps/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ name }),
      }, 30_000);
      return toBorneGps(row);
    },

    /** Supprime une borne GPS. */
    async deleteBorneGps(id: string): Promise<void> {
      await request<void>(`/api/bornes-gps/${encodeURIComponent(id)}`, { method: 'DELETE' }, 30_000);
    },

    /** Enregistre dans Malto une parcelle dessinée manuellement sur la carte. */
    async createParcel(payload: CreateMaltoParcelPayload): Promise<Record<string, unknown>> {
      return request<Record<string, unknown>>('/api/parcelles', {
        method: 'POST',
        body: JSON.stringify(payload),
      }, 30_000);
    },

    /** Enregistre le nouveau contour d'une parcelle (scission manuelle). */
    async updateParcelGeometry(id: string, payload: ParcelGeometryUpdate): Promise<Record<string, unknown>> {
      return request<Record<string, unknown>>(`/api/parcelles/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }, 30_000);
    },

    /** Supprime définitivement une parcelle enregistrée (ligne de la table `parcelles`). */
    async deleteParcel(id: string): Promise<void> {
      await request<void>(`/api/parcelles/${encodeURIComponent(id)}`, { method: 'DELETE' }, 30_000);
    },

    /**
     * Supprime uniquement la culture d'une parcelle : le contour, la superficie et
     * l'identité de la parcelle restent en base et sur la carte.
     */
    async deleteParcelCulture(id: string): Promise<void> {
      await request<void>(`/api/parcelles/${encodeURIComponent(id)}/culture`, { method: 'DELETE' }, 30_000);
    },

  /** Route absente côté Malto — simulation locale conservée. */
  async reportParcel(id: string, message: string): Promise<void> {
    if (!maltoConfigured()) { await wait(EXPORT_REPORT_FALLBACK_MS); return; }
    try {
      await request(`/api/parcelles/${encodeURIComponent(id)}/signalements`, {
        method: 'POST',
        body: JSON.stringify({ message }),
      });
    } catch (err) {
      console.warn('[AgriSat] Signalement non envoyé (route Malto absente) :', err);
    }
  },
    /** Modifie une parcelle (correction humaine de la culture détectée). */
    async correctParcelle(id: string, payload: ParcelUpdate): Promise<Record<string, unknown>> {
      return request<Record<string, unknown>>(`/api/parcelles/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }, 30_000);
    },

    /** Envoie une entrée d'audit au backend. */
    async logAudit(payload: AuditEntryCreate): Promise<AuditEntryDto> {
      return request<AuditEntryDto>('/api/audit', {
        method: 'POST',
        body: JSON.stringify(payload),
      }, 30_000);
    },

    /** Liste les entrées d'audit récentes. */
    async getAudit(): Promise<AuditEntryDto[]> {
      return request<AuditEntryDto[]>('/api/audit');
    },
};

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const EXPORT_FALLBACK_MS = 700;
const EXPORT_REPORT_FALLBACK_MS = 400;
// Les appels d'inférence Malto sont longs (scènes Sentinel-2 + modèle) : timeouts dédiés.
const ANALYZE_TIMEOUT_MS = 240_000;
const DETECT_PARCELS_TIMEOUT_MS = 600_000;
const ANALYZE_PARCEL_TIMEOUT_MS = 240_000;
const ZONE_PARCELS_TIMEOUT_MS = 600_000; // mode « mix » ≈ 5–7 min
const GEMINI_PARCELS_TIMEOUT_MS = 1_800_000; // jusqu'à 12 fenêtres, captures élargies et reprises réseau
const GEMINI_PARCELS_IDLE_TIMEOUT_MS = 600_000; // tolère les reprises Gemini (jusqu'à ~3 × 150 s) sans progrès
