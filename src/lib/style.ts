import type L from 'leaflet';
import type { CropResult, CultureId, DisplayMode, OthersStyle } from '../types';
import { darken } from './color';
import { isUncertain } from './filter';
import { strokeBoostForZoom } from './parcel-outline-style';

export interface StyleCtx {
  colors: Record<CultureId, string>;
  threshold: number;
  mode: DisplayMode;
  cultures: Set<CultureId>;
  othersStyle: OthersStyle;
  /** Zoom courant : épaissit les traits quand la carte est dézoomée. */
  zoom?: number;
}

/**
 * Style d'une parcelle. Changer couleur ou filtre ne fait que recalculer ceci :
 * aucune relance de l'IA (exigence REC-06).
 * L'incertitude n'est pas portée par la couleur seule : contour pointillé (incertain),
 * trait très espacé (obsolète), contour épais (vérifié / corrigé).
 */
export function computeStyle(r: CropResult, ctx: StyleCtx, selected: boolean): { visible: boolean; options: L.PathOptions } {
  const hasSel = ctx.mode !== 'general' && ctx.cultures.size > 0;
  const isSel = ctx.cultures.has(r.culture);
  const boost = strokeBoostForZoom(ctx.zoom ?? 15);

  if (hasSel && !isSel) {
    // La carte conserve toutes les parcelles : « Atténuer » les rend plus discrètes
    // au lieu de les retirer, afin qu'aucune parcelle enregistrée ne disparaisse.
    const fillOpacity = ctx.mode === 'filtre' && ctx.othersStyle === 'masque' ? 0.08 : 0.22;
    const opacity = ctx.mode === 'filtre' && ctx.othersStyle === 'masque' ? 0.3 : 0.55;
    return {
      visible: true,
      options: selected
        ? { color: '#111', weight: 3 + boost * 0.5, fillColor: '#9AA3A1', fillOpacity: 0.35, opacity: 1, dashArray: undefined }
        : { color: '#9AA3A1', weight: 1 + boost * 0.6, fillColor: '#B9C0BE', fillOpacity, opacity, dashArray: undefined },
    };
  }

  const fill = ctx.colors[r.culture];
  const uncertain = isUncertain(r, ctx.threshold);
  const obsolete = r.status === 'obsolete';
  const unknown = r.culture === 'inconnue';
  const validated = r.status === 'verifie_terrain' || r.status === 'corrige';

  let fillOpacity = hasSel ? 0.8 : 0.62;
  if (uncertain) fillOpacity *= 0.7;
  if (obsolete) fillOpacity *= 0.55;
  if (unknown) fillOpacity = 0.3;

  const options: L.PathOptions = {
    fillColor: fill,
    fillOpacity,
    color: darken(fill, 0.4),
    weight: (validated ? 2.3 : 1.35) + boost * (validated ? 0.8 : 0.7),
    opacity: 0.95,
    dashArray: unknown || uncertain ? '5 4' : obsolete ? '2 4' : undefined,
  };
  if (selected) Object.assign(options, { color: '#16231E', weight: 3.5 + boost * 0.6, fillOpacity: Math.max(fillOpacity, 0.75), dashArray: undefined });
  return { visible: true, options };
}
