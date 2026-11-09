/**
 * Bootstrap 100 % Malto — aucune donnée fictive dans les parcelles, régions, communes.
 *
 * Sources réelles (backend Malto, base Neon Postgres) :
 *   GET /api/parcelles      → parcelles FTW classifiées orge / autre culture (RF Sentinel-2)
 *   GET /api/zone-parcels   → tracés VHR (Delineate Anything) autour d'Antsirabe
 *
 * Régions et communes sont reconstruites À PARTIR DES PARCELLES réelles (enveloppe
 * convexe des centroïdes), plus aucune géométrie fictive. Les utilisateurs, analyses
 * et journal d'audit démarrent vides : Malto n'expose pas (encore) de routes pour eux.
 */
import type { Analysis, AuditEntry, Commune, LatLng, Parcel, Region, User } from '../types';
import { request } from './http';
import { maltoConfigured } from './services';
import { maltoToFrontend, type MaltoParcel } from './maltoAdapter';
import { convexHull, scaleAround, centroidOf, isSameParcelFootprint, ringAreaHa } from '../lib/geometry';
import { REJECTED_PARCEL_SOURCE } from '../lib/parcel-sources';
import type { RejectedParcel } from '../lib/rejections';

/** Réponse du bootstrap : données 100 % réelles, comptes/analyses vides. */
export interface BootstrapDb {
  regions: Region[];
  communes: Commune[];
  parcels: Parcel[];
  /** Contours automatiques supprimés — à réappliquer sur les nouveaux tracés. */
  rejectedParcels: RejectedParcel[];
  analyses: Analysis[];
  users: User[];
  audit: AuditEntry[];
}


/**
 * Construit une « commune » unique (et sa région) à partir des parcelles réelles :
 * enveloppe convexe de tous les centroïdes. Si Malto expose un jour plusieurs
 * régions, on regroupera ici par région réelle.
 */
function deriveZones(parcels: Parcel[]): { regions: Region[]; communes: Commune[] } {
  const centroids = parcels.filter((p) => !p.rejected).map((p) => p.centroid);
  if (!centroids.length) return { regions: [], communes: [] };

  const hull = convexHull(centroids);
  const ctr = centroidOf(hull);
  const region: Region = {
    id: 'malto-zone',
    name: 'Zone Malto (Vakinankaratra)',
    center: ctr,
    outline: scaleAround(hull, ctr, 1.12),
  };
  const commune: Commune = {
    id: 'malto-antsirabe',
    regionId: region.id,
    name: 'Antsirabe — données Malto',
    code: 'MALTO',
    center: ctr,
    outline: scaleAround(hull, ctr, 1.06),
    coverage: 'analysee',
    imageDate: null,
    cloudCover: 0,
  };
  return { regions: [region], communes: [commune] };
}

/**
 * Fusionne les lignes qui décrivent exactement la même parcelle.
 *
 * Une même parcelle peut exister plusieurs fois en base (contour importé puis
 * tracé manuel, réanalyses successives…). Sans fusion, la carte et les tableaux
 * affichaient deux cultures superposées. On garde la ligne la mieux renseignée
 * et on récupère les résultats des autres, pour ne rien perdre.
 */
function dedupeSameParcels(parcels: Parcel[]): Parcel[] {
  const score = (p: Parcel) =>
    (p.cultureDetail ? 100 : 0)
    + Object.values(p.results).filter((result) => result.culture !== 'inconnue').length * 10
    + (p.createdAt ? new Date(p.createdAt).getTime() / 1e15 : 0);
  const kept: Parcel[] = [];
  for (const parcel of parcels) {
    const index = kept.findIndex((candidate) => isSameParcelFootprint(candidate, parcel));
    if (index === -1) {
      kept.push(parcel);
      continue;
    }
    const current = kept[index];
    const keeper = score(parcel) > score(current) ? parcel : current;
    const other = keeper === parcel ? current : parcel;
    kept[index] = {
      ...keeper,
      cultureDetail: keeper.cultureDetail ?? other.cultureDetail,
      results: { ...other.results, ...keeper.results },
      corrections: [...other.corrections, ...keeper.corrections],
    };
  }
  return kept;
}

/** Assigne chaque parcelle à la commune/région dérivée (tout est dedans par construction). */
function assignZones(parcels: Parcel[], regions: Region[], communes: Commune[]): Parcel[] {
  return parcels.map((p) => ({
    ...p,
    regionId: regions[0]?.id ?? '',
    communeId: communes[0]?.id ?? '',
  }));
}

/**
 * Délai propre à la lecture de la table `parcelles`.
 *
 * Le backend relit toutes les lignes avec leurs colonnes JSONB (contours, séries
 * temporelles), ce qui coûte 20 à 35 s sur Neon, réveil du calcul compris. Un délai
 * de 20 s coupait la requête avant la réponse : la carte restait vide alors que la
 * base était saine. Marge au-dessus du timeout serveur (60 s).
 */
const PARCELLES_TIMEOUT_MS = 120_000;

/** Import KML à masquer dans le projet sans supprimer les lignes de la base. */
const HIDDEN_KML_SOURCE = /import\s+kml\s+[—–-]\s*tritriva_project\.kml\s+[—–-]/i;

/** Bootstrap réel : parcelles Malto enregistrées en base + zones dérivées + comptes vides. */
export async function bootstrapReal(): Promise<BootstrapDb> {
  if (!maltoConfigured()) {
    console.warn('[AgriSat] VITE_MALTO_API_URL non défini — aucune donnée affichée (backend non configuré).');
    return { regions: [], communes: [], parcels: [], rejectedParcels: [], analyses: [], users: [], audit: [] };
  }

  // 1) Parcelles classifiées enregistrées dans la base de données Malto.
  // Les lignes « Tracé automatique supprimé » sont des marqueurs de suppression,
  // pas des parcelles : on les renvoie séparément pour que le traçage automatique
  // ne les réaffiche pas. Les lignes importées de Tritriva sont exclues du projet.
  const rows = await request<MaltoParcel[]>('/api/parcelles', {}, PARCELLES_TIMEOUT_MS);
  const kept: MaltoParcel[] = [];
  const rejectedParcels: RejectedParcel[] = [];
  for (const row of rows) {
    if (HIDDEN_KML_SOURCE.test(row.notes ?? '')) continue;
    if (row.data_source !== REJECTED_PARCEL_SOURCE) {
      kept.push(row);
      continue;
    }
    const coords: LatLng[] = (row.coordinates ?? []).map((c) => [c.lat, c.lng] as LatLng);
    if (coords.length < 3) continue;
    const centroid: LatLng = row.center_lat != null && row.center_lng != null
      ? [row.center_lat, row.center_lng]
      : centroidOf(coords);
    rejectedParcels.push({
      id: row.id,
      coords,
      centroid,
      areaHa: row.surface_ha && row.surface_ha > 0 ? row.surface_ha : ringAreaHa(coords),
      at: row.created_at ?? new Date().toISOString(),
    });
  }
  const ftw = dedupeSameParcels(maltoToFrontend(kept));

  // Plus de pré-chargement statique VHR en base : les délimitations affichées
  // proviennent des imports KML, des tracés manuels et de la détection Gemini.
  const zones = deriveZones(ftw);
  const parcels = assignZones(ftw, zones.regions, zones.communes);

  console.info(`[AgriSat] Données réelles : ${parcels.length} parcelles enregistrées, ${zones.regions.length} région(s), ${zones.communes.length} commune(s).`);

  return {
    regions: zones.regions,
    communes: zones.communes,
    parcels,
    rejectedParcels,
    analyses: [],
    users: [],
    audit: [],
  };
}
