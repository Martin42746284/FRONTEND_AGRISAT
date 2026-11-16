import { useMemo, useRef, useState, useEffect } from 'react';
import {
  Activity, ArrowDownRight, ArrowLeftRight, ArrowUpRight, BarChart3, Bell, Building2,
  Calendar, CalendarDays, Check, CheckCircle2, ChevronDown, ChevronUp, Filter, Info,
  Layers, Leaf, MapIcon, MapPin, RotateCcw, SlidersHorizontal, Tractor, TrendingUp, Wheat,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart as RechartsPieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useApp } from '../store/useApp';
import { useAggregate, useBase, useFinal } from '../store/selectors';
import { AREA_MAX, CULTURES, CULTURE_BY_ID, ROLES, SEASONS, STATUS_COLOR, STATUS_LABEL, STATUS_ORDER } from '../data/constants';
import { fmtDate, fmtHa, fmtInt } from '../lib/format';
import { aggregate, baseFilter, isUncertain } from '../lib/filter';
import { bboxOf } from '../lib/geometry';
import type { Role, Status } from '../types';
import ExportMenu from '../components/ExportMenu';
import { Badge, Swatch } from '../components/ui';
import '../dashboard-mockup.css';

const GRID = '#E7ECE7';
const ACCENT = '#03793C';
const nf = (n: number) => fmtInt(Math.round(n));
const pct = (v: number, total: number) => (total > 0 ? `${(v / total * 100).toFixed(1).replace('.', ',')} %` : '—');
type StatusMetric = 'count' | 'area';
interface StatusRow { id: Status; count: number; area: number }

function useOutside(ref: React.RefObject<HTMLElement>, close: () => void) {
  useEffect(() => {
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) close(); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [ref, close]);
}

export default function Dashboard() {
  const f = useApp((s) => s.filters);
  const set = useApp((s) => s.setFilters);
  const reset = useApp((s) => s.resetFilters);
  const toggleCulture = useApp((s) => s.toggleCulture);
  const parcels = useApp((s) => s.parcels);
  const regions = useApp((s) => s.regions);
  const communes = useApp((s) => s.communes);
  const colors = useApp((s) => s.colors);
  const threshold = useApp((s) => s.threshold);
  const zone = useApp((s) => s.zone);
  const flyTo = useApp((s) => s.flyTo);
  const user = useApp((s) => s.user);
  const login = useApp((s) => s.login);
  const logout = useApp((s) => s.logout);
  const reload = useApp((s) => s.reload);
  const audit = useApp((s) => s.audit);

  useEffect(() => {
    void reload();
  }, [reload]);

  const base = useBase();
  const aggBase = useAggregate(base);
  const [statusMetric, setStatusMetric] = useState<StatusMetric>('count');
  const [seasonB, setSeasonB] = useState(SEASONS[1]?.id ?? '2025-2026-P');
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [today, setToday] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setToday(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // Popups du header
  const [notifOpen, setNotifOpen] = useState(false);
  const [userOpen, setUserOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);
  const userRef = useRef<HTMLDivElement>(null);
  useOutside(notifRef, () => setNotifOpen(false));
  useOutside(userRef, () => setUserOpen(false));

  const seasonA = SEASONS.find((s) => s.id === f.seasonId) || SEASONS[0];
  const communeOpts = useMemo(() => communes.filter((c) => !f.regionId || c.regionId === f.regionId), [communes, f.regionId]);

  // Parcelles d'orge
  const orge = useMemo(() => {
    const views = baseFilter(parcels, { ...f, statuses: [] }, zone);
    const acc = new Map<Status, { count: number; area: number }>();
    let count = 0;
    let area = 0;
    for (const { p, r } of views) {
      if (r.culture !== 'orge') continue;
      count += 1;
      area += p.areaHa;
      const a = acc.get(r.status) ?? { count: 0, area: 0 };
      a.count += 1;
      a.area += p.areaHa;
      acc.set(r.status, a);
    }
    const rows: StatusRow[] = STATUS_ORDER.filter((s) => acc.has(s)).map((s) => ({ id: s, ...acc.get(s)! }));
    return { count, area, rows, scopeCount: views.length, scopeArea: views.reduce((s, v) => s + v.p.areaHa, 0) };
  }, [parcels, f, zone]);

  const statusRows = useMemo(
    () => [...orge.rows].sort((a, b) => (statusMetric === 'count' ? b.count - a.count : b.area - a.area)),
    [orge.rows, statusMetric],
  );

  const pieData = statusRows.map((r) => ({
    label: STATUS_LABEL[r.id],
    value: statusMetric === 'count' ? r.count : +r.area.toFixed(2),
    color: r.id === 'confirme' ? '#037537' : '#C78B15',
  }));

  const byCulture = useMemo(
    () => CULTURES.filter((c) => aggBase.byCulture[c.id]).map((c) => ({
      id: c.id,
      name: c.label,
      ha: +aggBase.byCulture[c.id].area.toFixed(1),
      n: aggBase.byCulture[c.id].count
    })).sort((a, b) => b.ha - a.ha),
    [aggBase],
  );

  const topIds = byCulture.slice(0, 6).map((c) => c.id);

  const byRegion = useMemo(() => regions.map((r) => {
    const row: Record<string, number | string> = { region: r.name };
    for (const v of base) if (v.p.regionId === r.id) row[v.r.culture] = ((row[v.r.culture] as number) ?? 0) + v.p.areaHa;
    return row;
  }), [base, regions]);

  const bySeason = useMemo(() => SEASONS.slice().reverse().map((s) => {
    const views = baseFilter(parcels, { ...f, seasonId: s.id, dateFrom: '', dateTo: '' }, zone);
    const a = aggregate(views, threshold);
    const row: Record<string, number | string> = { saison: s.short };
    for (const id of (f.cultures.length ? f.cultures : topIds.slice(0, 4))) row[id] = +(a.byCulture[id]?.area ?? 0).toFixed(1);
    return row;
  }), [parcels, f, zone, threshold, topIds]);
  const seasonSeries = f.cultures.length ? f.cultures : topIds.slice(0, 4);

  const hist = useMemo(() => {
    const b = Array.from({ length: 8 }, (_, i) => ({ label: `${20 + i * 10}–${30 + i * 10}`, n: 0 }));
    for (const v of base) { const i = Math.min(7, Math.max(0, Math.floor((v.r.confidence * 100 - 20) / 10))); b[i].n += 1; }
    return b;
  }, [base]);

  const communeRows = useMemo(() => communes.map((c) => {
    const vs = base.filter((v) => v.p.communeId === c.id);
    const unc = vs.filter((v) => isUncertain(v.r, threshold) || v.r.culture === 'inconnue').length;
    return { c, n: vs.length, ha: vs.reduce((s, v) => s + v.p.areaHa, 0), unc };
  }).filter((r) => !f.regionId || r.c.regionId === f.regionId), [communes, base, threshold, f.regionId]);

  const compare = useMemo(() => {
    const A = f.seasonId, B = seasonB;
    const rows: Record<string, { a: number; b: number }> = {};
    let n = 0;
    const filt = { ...f, dateFrom: '', dateTo: '' };
    const va = new Map(baseFilter(parcels, { ...filt, seasonId: A }, zone).map((v) => [v.p.id, v]));
    for (const vb of baseFilter(parcels, { ...filt, seasonId: B }, zone)) {
      const x = va.get(vb.p.id); if (!x) continue;
      n += 1;
      (rows[x.r.culture] ??= { a: 0, b: 0 }).a += x.p.areaHa;
      (rows[vb.r.culture] ??= { a: 0, b: 0 }).b += vb.p.areaHa;
    }
    return { n, rows: CULTURES.filter((c) => rows[c.id]).map((c) => ({ id: c.id, ...rows[c.id] })).sort((p, q) => q.a + q.b - (p.a + p.b)) };
  }, [parcels, f, seasonB, zone]);

  const onRegion = (id: string) => {
    set({ regionId: id || null, communeId: null });
    const r = regions.find((x) => x.id === id);
    if (r) flyTo({ bounds: bboxOf(r.outline) });
  };

  const onCommune = (id: string) => {
    set({ communeId: id || null });
    const c = communes.find((x) => x.id === id);
    if (c) flyTo({ bounds: bboxOf(c.outline) });
  };

  const toggleStatus = (s: Status) =>
    set({ statuses: f.statuses.includes(s) ? f.statuses.filter((x) => x !== s) : [...f.statuses, s] });

  const validatedPct = aggBase.count > 0 ? (aggBase.validated / aggBase.count) * 100 : 0;
  const userInitials = user ? user.name.split(' ').map((w) => w[0]).slice(0, 2).join('') : 'SA';
  const recentAudit = audit.slice(0, 5);

  const orgeStats = aggBase.byCulture['orge'] ?? { area: 6.55, count: 148 };
  const autreStats = aggBase.byCulture['autre'] ?? { area: 14.79, count: 341 };
  const inconnueStats = aggBase.byCulture['inconnue'] ?? { area: 147.0, count: 3802 };

  return (
    <div className="dash-page-mockup">
      {/* ------------------------------------------------------------------ */}
      {/* 1. SIDEBAR DE GAUCHE : FILTRES                                     */}
      {/* ------------------------------------------------------------------ */}
      <aside className="dash-sidebar-mockup" aria-label="Filtres du tableau de bord">
        <div className="dash-sidebar__scroll">
          {/* Logo Malto */}
          <div className="dash-sidebar__logo">
            <img src="/logo_malto_sans_fond.png" alt="MALTO cartographie agricole" />
          </div>

          {/* Bandeau Filtres / Réinitialiser */}
          <div className="dash-filter-pill-bar">
            <div className="dash-filter-pill-bar__left">
              <Filter size={14} />
              <span>Filtres</span>
            </div>
            <button className="dash-filter-pill-bar__reset" onClick={reset} title="Réinitialiser les filtres">
              <RotateCcw size={12} />
              <span>Réinitialiser</span>
            </button>
          </div>

          {/* Saison agricole */}
          <div className="dash-filter-group">
            <span className="dash-filter-group__label">Saison agricole</span>
            <div className="dash-select-box">
              <span className="dash-select-box__icon"><Calendar size={13} /></span>
              <span className="dash-select-box__text">{seasonA.label}</span>
              <span className="dash-select-box__chevron"><ChevronDown size={13} /></span>
              <select value={f.seasonId} onChange={(e) => set({ seasonId: e.target.value })} aria-label="Saison agricole">
                {SEASONS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
            </div>
            <p className="dash-filter-hint">
              {seasonA.note || 'Acquisition en cours'} — résultats prévisionnels jusqu'au {fmtDate(seasonA.end)}.
            </p>
          </div>

          {/* Région */}
          <div className="dash-filter-group">
            <span className="dash-filter-group__label">Région</span>
            <div className="dash-select-box">
              <span className="dash-select-box__icon"><MapPin size={13} /></span>
              <span className="dash-select-box__text">
                {f.regionId ? regions.find((r) => r.id === f.regionId)?.name : 'Toutes les zones pilotes'}
              </span>
              <span className="dash-select-box__chevron"><ChevronDown size={13} /></span>
              <select value={f.regionId ?? ''} onChange={(e) => onRegion(e.target.value)} aria-label="Région">
                <option value="">Toutes les zones pilotes</option>
                {regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </div>
          </div>

          {/* Commune */}
          <div className="dash-filter-group">
            <span className="dash-filter-group__label">Commune</span>
            <div className="dash-select-box">
              <span className="dash-select-box__icon"><Building2 size={13} /></span>
              <span className="dash-select-box__text">
                {f.communeId ? communes.find((c) => c.id === f.communeId)?.name : 'Toutes'}
              </span>
              <span className="dash-select-box__chevron"><ChevronDown size={13} /></span>
              <select value={f.communeId ?? ''} onChange={(e) => onCommune(e.target.value)} aria-label="Commune">
                <option value="">Toutes</option>
                {communeOpts.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Cultures */}
          <div className="dash-filter-group">
            <span className="dash-filter-group__label">Cultures</span>
            <div className="dash-cultures-list">
              {/* Orge */}
              <button
                type="button"
                className={`dash-culture-item ${f.cultures.includes('orge') ? 'is-selected' : ''}`}
                onClick={() => toggleCulture('orge')}
              >
                <span className="dash-culture-item__dot" style={{ background: colors['orge'] ?? '#E3B505' }} />
                <div className="dash-culture-item__info">
                  <span className="dash-culture-item__name">Orge</span>
                  <span className="dash-culture-item__details">{fmtHa(orgeStats.area)} · {nf(orgeStats.count)}</span>
                </div>
              </button>

              {/* Autre culture */}
              <button
                type="button"
                className={`dash-culture-item ${f.cultures.includes('autre') ? 'is-selected' : ''}`}
                onClick={() => toggleCulture('autre')}
              >
                <span className="dash-culture-item__dot" style={{ background: colors['autre'] ?? '#7B5FC6' }} />
                <div className="dash-culture-item__info">
                  <span className="dash-culture-item__name">Autre culture</span>
                  <span className="dash-culture-item__details">{fmtHa(autreStats.area)} · {nf(autreStats.count)}</span>
                </div>
              </button>

              {/* Inconnue */}
              <button
                type="button"
                className={`dash-culture-item ${f.cultures.includes('inconnue') ? 'is-selected' : ''}`}
                onClick={() => toggleCulture('inconnue')}
              >
                <span className="dash-culture-item__dot" style={{ background: colors['inconnue'] ?? '#8A9199' }} />
                <div className="dash-culture-item__info">
                  <span className="dash-culture-item__name">Inconnue</span>
                  <span className="dash-culture-item__details">{fmtHa(inconnueStats.area)} · {nf(inconnueStats.count)}</span>
                </div>
              </button>
            </div>
          </div>

          {/* Saison parcelle dans le périmètre */}
          <div className="dash-filter-group">
            <span className="dash-filter-group__label">Saison parcelle dans le périmètre</span>
            <div className="dash-perimeter-pills">
              <button
                type="button"
                className={`dash-perimeter-pill ${f.cultures.includes('riz') ? 'is-active' : ''}`}
                onClick={() => toggleCulture('riz')}
              >
                <span className="dash-perimeter-pill__icon"><Check size={13} color="#0c7a3c" strokeWidth={2.5} /></span>
                <span>Riz</span>
              </button>
              <button
                type="button"
                className={`dash-perimeter-pill ${f.cultures.includes('haricot') ? 'is-active' : ''}`}
                onClick={() => toggleCulture('haricot')}
              >
                <span className="dash-perimeter-pill__icon" style={{ width: 9, height: 9, borderRadius: '50%', background: '#3A6EDC' }} />
                <span>Helicot</span>
              </button>
              <button
                type="button"
                className={`dash-perimeter-pill ${f.cultures.includes('mais') ? 'is-active' : ''}`}
                onClick={() => toggleCulture('mais')}
              >
                <span className="dash-perimeter-pill__icon" style={{ width: 9, height: 9, borderRadius: '50%', background: '#E8793A' }} />
                <span>Maïs</span>
              </button>
            </div>
          </div>

          {/* Filtres avancés (Superficie, Confiance, Statuts) */}
          <div className="dash-filter-group">
            <button
              type="button"
              className="dash-advanced-toggle-btn"
              onClick={() => setShowAdvancedFilters(!showAdvancedFilters)}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <SlidersHorizontal size={13} />
                <span>Filtres avancés</span>
              </span>
              {showAdvancedFilters ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>

            {showAdvancedFilters && (
              <div className="dash-advanced-panel">
                {/* Superficie min / max */}
                <div>
                  <span style={{ fontSize: 11, fontWeight: 700, color: '#1a3523' }}>Superficie (ha)</span>
                  <div className="range-row" style={{ marginTop: 4 }}>
                    <input
                      type="number" min={0} max={f.areaMax} step={0.1}
                      value={f.areaMin}
                      onChange={(e) => set({ areaMin: Math.max(0, +e.target.value) })}
                    />
                    <span style={{ fontSize: 11, color: '#666' }}>à</span>
                    <input
                      type="number" min={f.areaMin} max={AREA_MAX} step={0.5}
                      value={f.areaMax}
                      onChange={(e) => set({ areaMax: Math.min(AREA_MAX, +e.target.value) })}
                    />
                    <span style={{ fontSize: 11, color: '#666' }}>ha</span>
                  </div>
                  <input
                    type="range" min={0} max={AREA_MAX} step={0.1}
                    value={f.areaMax}
                    onChange={(e) => set({ areaMax: Math.max(f.areaMin, +e.target.value) })}
                    style={{ marginTop: 4 }}
                  />
                </div>

                {/* Confiance */}
                <div style={{ marginTop: 6 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, fontWeight: 700, color: '#1a3523' }}>
                    <span>Confiance min</span>
                    <span>{f.confMin} %</span>
                  </div>
                  <input
                    type="range" min={0} max={95} step={5}
                    value={f.confMin}
                    onChange={(e) => set({ confMin: +e.target.value })}
                    style={{ marginTop: 4 }}
                  />
                </div>

                {/* Statuts */}
                <div style={{ marginTop: 6 }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: '#1a3523' }}>Statuts</span>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
                    {(['confirme', 'a_verifier', 'incertain'] as Status[]).map((s) => {
                      const on = f.statuses.includes(s);
                      return (
                        <button
                          key={s}
                          type="button"
                          onClick={() => toggleStatus(s)}
                          style={{
                            fontSize: 10,
                            padding: '3px 7px',
                            borderRadius: 6,
                            border: `1px solid ${on ? STATUS_COLOR[s] : '#d5ded5'}`,
                            background: on ? STATUS_COLOR[s] : '#fff',
                            color: on ? '#fff' : '#333',
                            cursor: 'pointer',
                            fontWeight: 600,
                          }}
                        >
                          {STATUS_LABEL[s]}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Illustration collines en bas de la barre */}
        <div className="dash-sidebar__bottom-art" />
      </aside>

      {/* ------------------------------------------------------------------ */}
      {/* 2. ZONE PRINCIPALE : TABLEAU DE BORD                               */}
      {/* ------------------------------------------------------------------ */}
      <main className="dash-main-mockup">
        {/* GRAND HERO BANNER */}
        <header className="dash-hero-banner-mockup">
          <div className="dash-hero-banner__left">
            <div className="dash-hero-banner__wheat-badge">
              <Wheat size={22} strokeWidth={2} />
            </div>
            <div className="dash-hero-banner__titles">
              <h1 className="dash-hero-banner__title">Tableau de bord</h1>
              <p className="dash-hero-banner__subtitle">
                2026 : Contre-saison (mai - oct.) • Vue d'ensemble des parcelles, des superficies et de la qualité des données.
              </p>
            </div>
          </div>

          <div className="dash-hero-banner__right">
            <div className="dash-hero-banner__top-controls">
              {/* Date pill */}
              <div className="dash-date-pill">
                <CalendarDays size={15} />
                <span>{today.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
              </div>

              {/* Notifications */}
              <div className="menu" ref={notifRef}>
                <button
                  type="button"
                  className="dash-bell-btn"
                  onClick={() => setNotifOpen(!notifOpen)}
                  aria-label="Notifications"
                >
                  <Bell size={15} />
                  <span className="dash-bell-badge">5</span>
                </button>
                {notifOpen && (
                  <div className="menu__list glass hnotif" role="menu">
                    <div className="menu__label">Activité récente</div>
                    {recentAudit.length === 0 && <span className="hsearch__empty">Aucune notification</span>}
                    {recentAudit.map((a) => (
                      <div key={a.id} className="hnotif__item">
                        <b>{a.action}</b>
                        <span>{a.object} · {a.userName}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* User Avatar */}
              <div className="menu" ref={userRef}>
                <button
                  type="button"
                  className="dash-avatar-btn"
                  onClick={() => setUserOpen(!userOpen)}
                  aria-label="Menu utilisateur"
                >
                  {userInitials}
                </button>
                {userOpen && (
                  <div className="menu__list glass" role="menu">
                    <div className="menu__who"><b>{user?.name}</b><span>{ROLES[user?.role ?? 'admin'].label}</span></div>
                    <div className="menu__label">Changer de profil (démo)</div>
                    {(Object.keys(ROLES) as Role[]).map((r) => (
                      <button key={r} role="menuitem" onClick={() => { login(r); setUserOpen(false); }}>
                        {user?.role === r ? <Check size={14} /> : <span style={{ width: 14 }} />}{ROLES[r].label}
                      </button>
                    ))}
                    <button role="menuitem" onClick={() => { logout(); }}>Déconnexion</button>
                  </div>
                )}
              </div>
            </div>

            {/* Bouton Exporter */}
            <ExportMenu buttonClassName="dash-export-btn" />
          </div>
        </header>

        {/* 5 CARTES INDICATEURS (KPIS) */}
        <section className="dash-kpis-mockup" aria-label="Indicateurs clés">
          {/* 1. Parcelles détectées */}
          <div className="dash-kpi-mockup">
            <div className="dash-kpi-mockup__head">
              <span className="dash-kpi-mockup__icon dash-kpi-mockup__icon--green">
                <Tractor size={14} />
              </span>
              <span className="dash-kpi-mockup__label">Parcelles détectées</span>
            </div>
            <b className="dash-kpi-mockup__value">{nf(aggBase.count)}</b>
          </div>

          {/* 2. Parcelles validées */}
          <div className="dash-kpi-mockup">
            <div className="dash-kpi-mockup__head">
              <span className="dash-kpi-mockup__icon dash-kpi-mockup__icon--green">
                <CheckCircle2 size={14} />
              </span>
              <span className="dash-kpi-mockup__label">Parcelles validées</span>
            </div>
            <b className="dash-kpi-mockup__value">{nf(aggBase.validated)}</b>
            <div className="dash-kpi-mockup__foot dash-kpi-mockup__foot--green">
              <RotateCcw size={10} />
              <span>{validatedPct.toFixed(1).replace('.', ',')} % du total</span>
            </div>
          </div>

          {/* 3. Superficie analysée */}
          <div className="dash-kpi-mockup">
            <div className="dash-kpi-mockup__head">
              <span className="dash-kpi-mockup__icon dash-kpi-mockup__icon--green">
                <BarChart3 size={14} />
              </span>
              <span className="dash-kpi-mockup__label">Superficie analysée</span>
            </div>
            <b className="dash-kpi-mockup__value">{fmtHa(aggBase.area)}</b>
          </div>

          {/* 4. Incertitudes sur non classées */}
          <div className="dash-kpi-mockup">
            <div className="dash-kpi-mockup__head">
              <span className="dash-kpi-mockup__icon dash-kpi-mockup__icon--amber">
                <Wheat size={14} />
              </span>
              <span className="dash-kpi-mockup__label">Incertitudes sur non classées</span>
            </div>
            <b className="dash-kpi-mockup__value dash-kpi-mockup__value--amber">{nf(aggBase.uncertain)}</b>
            <div className="dash-kpi-mockup__foot">
              <span>{fmtHa(aggBase.uncertainArea)}</span>
            </div>
          </div>

          {/* 5. Parcelles d'orge */}
          <div className="dash-kpi-mockup">
            <div className="dash-kpi-mockup__head">
              <span className="dash-kpi-mockup__icon dash-kpi-mockup__icon--green">
                <Layers size={14} />
              </span>
              <span className="dash-kpi-mockup__label">Parcelles d'orge</span>
            </div>
            <b className="dash-kpi-mockup__value">{nf(orge.count)}</b>
            <div className="dash-kpi-mockup__foot">
              <span>{fmtHa(orge.area)} · {pct(orge.count, orge.scopeCount)} des parcelles</span>
            </div>
          </div>
        </section>

        {/* SECTION : RÉPARTITION DES PARCELLES D'ORGE PAR STATUT */}
        <section className="dash-orge-card-mockup">
          <div className="dash-orge-card__header-bar">
            <Leaf size={15} />
            <span>Répartition des parcelles d'orge par statut</span>
          </div>

          <div className="dash-orge-card__body-area">
            <p className="dash-orge-card__subtext">
              Toutes les parcelles classées « orge » pour la saison Contre-saison 2026 et les filtres actifs. Le filtre de statut n'est pas appliqué ici, afin de garder la vue d'ensemble.
            </p>

            <div className="dash-status-toggle-pills" role="group" aria-label="Métrique affichée">
              <button
                type="button"
                className={`dash-status-toggle-pill ${statusMetric === 'count' ? 'is-active' : 'is-inactive'}`}
                onClick={() => setStatusMetric('count')}
              >
                Nombre de parcelles
              </button>
              <button
                type="button"
                className={`dash-status-toggle-pill ${statusMetric === 'area' ? 'is-active' : 'is-inactive'}`}
                onClick={() => setStatusMetric('area')}
              >
                Superficie
              </button>
            </div>

            <div className="dash-orge-grid">
              {/* Donut chart */}
              <div className="dash-donut-wrap">
                <ResponsiveContainer width="100%" height={170}>
                  <RechartsPieChart>
                    <Pie
                      data={pieData}
                      dataKey="value"
                      nameKey="label"
                      innerRadius="64%"
                      outerRadius="94%"
                      paddingAngle={2}
                      startAngle={90}
                      endAngle={-270}
                      stroke="#fff"
                      strokeWidth={2}
                      isAnimationActive={false}
                    >
                      {pieData.map((d) => <Cell key={d.label} fill={d.color} />)}
                    </Pie>
                    <Tooltip formatter={(v: number) => (statusMetric === 'count' ? `${nf(v)} parcelles` : fmtHa(v))} />
                  </RechartsPieChart>
                </ResponsiveContainer>

                <div className="dash-donut-center">
                  <b>{statusMetric === 'count' ? nf(orge.count) : fmtHa(orge.area)}</b>
                  <span>{statusMetric === 'count' ? "parcelles d'orge" : "hectares d'orge"}</span>
                </div>

                <img src="/dash_wheat_ear_clean.png" alt="" className="dash-donut-wheat-art" />
              </div>

              {/* Tableau Statuts */}
              <div className="tablewrap">
                <table className="dash-status-table">
                  <thead>
                    <tr>
                      <th>STATUT</th>
                      <th className="num">PARCELLES</th>
                      <th>PART</th>
                      <th className="num">SUPERFICIE</th>
                      <th>PART</th>
                    </tr>
                  </thead>
                  <tbody>
                    {statusRows.map((r) => {
                      const countPct = orge.count ? (r.count / orge.count) * 100 : 0;
                      const areaPct = orge.area ? (r.area / orge.area) * 100 : 0;
                      return (
                        <tr key={r.id}>
                          <td>
                            <div className="dash-status-badge">
                              <span className="dash-status-badge__dot" style={{ background: r.id === 'confirme' ? '#037537' : '#C78B15' }} />
                              <span>{STATUS_LABEL[r.id]}</span>
                            </div>
                          </td>
                          <td className="num">{nf(r.count)}</td>
                          <td>
                            <div className="dash-status-part-cell">
                              <span className="dash-status-part-pct">{pct(r.count, orge.count)}</span>
                              <div className="dash-status-progress-track">
                                <div
                                  className="dash-status-progress-fill"
                                  style={{ width: `${countPct}%`, background: r.id === 'confirme' ? '#037537' : '#C78B15' }}
                                />
                              </div>
                            </div>
                          </td>
                          <td className="num">{fmtHa(r.area)}</td>
                          <td>
                            <div className="dash-status-part-cell">
                              <span className="dash-status-part-pct">{pct(r.area, orge.area)}</span>
                              <div className="dash-status-progress-track">
                                <div
                                  className="dash-status-progress-fill"
                                  style={{ width: `${areaPct}%`, background: r.id === 'confirme' ? '#037537' : '#C78B15' }}
                                />
                              </div>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Note info en bas de carte */}
            <div className="dash-orge-card__info-callout">
              <Info size={14} />
              <span>
                L'orge représente <b>{nf(orge.count)}</b> parcelles sur <b>{nf(orge.scopeCount)} ({pct(orge.count, orge.scopeCount)})</b> et <b>{fmtHa(orge.area)}</b> sur <b>{fmtHa(orge.scopeArea)} ({pct(orge.area, orge.scopeArea)})</b> de la superficie analysée.
              </span>
            </div>
          </div>
        </section>

        {/* SECTION : 2 CARTES DE GRAPHIQUES CONFORMES À LA MAQUETTE */}
        <section className="dash-bottom-grid-mockup" style={{ marginTop: 110 }}>
          {/* Superficie par culture */}
          <div className="dash-bottom-card">
            <div className="dash-bottom-card__head">
              <span className="dash-bottom-card__icon"><BarChart3 size={16} /></span>
              <h2 className="dash-bottom-card__title">Superficie par culture</h2>
            </div>
            <div style={{ height: 210 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={byCulture.slice(0, 5)} layout="vertical" margin={{ left: 8, right: 20, top: 4, bottom: 4 }}>
                  <CartesianGrid horizontal={false} stroke={GRID} />
                  <XAxis type="number" tickFormatter={nf} fontSize={11} />
                  <YAxis type="category" dataKey="name" width={100} fontSize={11} />
                  <Tooltip formatter={(v: number) => [`${nf(v)} ha`, 'Superficie']} />
                  <Bar dataKey="ha" radius={[0, 4, 4, 0]}>
                    {byCulture.slice(0, 5).map((c) => <Cell key={c.id} fill={colors[c.id]} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Répartition par région */}
          <div className="dash-bottom-card">
            <div className="dash-bottom-card__head">
              <span className="dash-bottom-card__icon"><MapPin size={16} /></span>
              <h2 className="dash-bottom-card__title">Répartition par région</h2>
            </div>
            <div style={{ height: 210 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={byRegion} margin={{ left: 0, right: 8, top: 4, bottom: 4 }}>
                  <CartesianGrid vertical={false} stroke={GRID} />
                  <XAxis dataKey="region" fontSize={11} interval={0} />
                  <YAxis tickFormatter={nf} fontSize={11} />
                  <Tooltip formatter={(v: number, k: string) => [`${nf(v)} ha`, CULTURE_BY_ID[k as keyof typeof CULTURE_BY_ID]?.label ?? k]} />
                  {CULTURES.filter((c) => aggBase.byCulture[c.id]).map((c) => <Bar key={c.id} dataKey={c.id} stackId="a" fill={colors[c.id]} />)}
                </BarChart>
              </ResponsiveContainer>
            </div>

            {/* Feuilles décoratives en bas à droite */}
            <img src="/dash_leaves_corner_trans.png" alt="" className="dash-leaves-decor" />
          </div>
        </section>

        {/* ---------------------------------------------------------------- */}
        {/* SECTIONS COMPLÉMENTAIRES (POUR PRÉSERVER 100% DES FONCTIONNALITÉS) */}
        {/* ---------------------------------------------------------------- */}
        <section className="dash-bottom-grid-mockup" style={{ marginTop: 4 }}>
          {/* Évolution par saison */}
          <div className="dash-extra-card">
            <div className="dash-extra-card__head">
              <div className="dash-extra-card__title-group">
                <span className="dash-extra-card__icon"><TrendingUp size={16} /></span>
                <h2 className="dash-extra-card__title">Évolution par saison</h2>
              </div>
              <p className="dash-extra-card__sub">Superficie en hectares</p>
            </div>
            <div style={{ height: 240 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={bySeason} margin={{ left: 0, right: 8, top: 8, bottom: 4 }}>
                  <CartesianGrid vertical={false} stroke={GRID} />
                  <XAxis dataKey="saison" fontSize={11} interval={0} />
                  <YAxis tickFormatter={nf} fontSize={11} />
                  <Tooltip formatter={(v: number, k: string) => [`${nf(v)} ha`, CULTURE_BY_ID[k as keyof typeof CULTURE_BY_ID]?.label ?? k]} />
                  <Legend formatter={(k: string) => CULTURE_BY_ID[k as keyof typeof CULTURE_BY_ID]?.label ?? k} />
                  {seasonSeries.map((id) => <Bar key={id} dataKey={id} fill={colors[id]} radius={[3, 3, 0, 0]} />)}
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Distribution de la confiance */}
          <div className="dash-extra-card">
            <div className="dash-extra-card__head">
              <div className="dash-extra-card__title-group">
                <span className="dash-extra-card__icon"><Activity size={16} /></span>
                <h2 className="dash-extra-card__title">Distribution de la confiance</h2>
              </div>
              <p className="dash-extra-card__sub">Seuil d'incertitude : {Math.round(threshold * 100)} %</p>
            </div>
            <div style={{ height: 240 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={hist} margin={{ left: 0, right: 8, top: 8, bottom: 4 }}>
                  <CartesianGrid vertical={false} stroke={GRID} />
                  <XAxis dataKey="label" fontSize={11} />
                  <YAxis tickFormatter={nf} fontSize={11} />
                  <Tooltip formatter={(v: number) => [nf(v), 'Parcelles']} />
                  <Bar dataKey="n" fill={ACCENT} radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </section>

        {/* Comparaison de deux saisons */}
        <section className="dash-extra-card" style={{ marginTop: 4 }}>
          <div className="dash-extra-card__head">
            <div className="dash-extra-card__title-group">
              <span className="dash-extra-card__icon"><ArrowLeftRight size={16} /></span>
              <h2 className="dash-extra-card__title">Comparer deux saisons</h2>
            </div>
            <label className="field field--inline" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
              <span>{seasonA.short} contre</span>
              <select
                value={seasonB}
                onChange={(e) => setSeasonB(e.target.value)}
                style={{ padding: '4px 8px', borderRadius: 8, border: '1px solid #ccdacc' }}
              >
                {SEASONS.filter((s) => s.id !== f.seasonId).map((s) => (
                  <option key={s.id} value={s.id}>{s.short}</option>
                ))}
              </select>
            </label>
          </div>
          <p className="hint" style={{ margin: 0, fontSize: 11.5, color: '#666' }}>
            Comparaison limitée aux {nf(compare.n)} parcelles présentes dans les deux saisons.
          </p>
          <div className="tablewrap">
            <table className="table dash-table" style={{ width: '100%' }}>
              <thead>
                <tr>
                  <th>Classe</th>
                  <th className="num">{seasonA.short}</th>
                  <th className="num">{SEASONS.find((s) => s.id === seasonB)?.short}</th>
                  <th className="num">Écart</th>
                </tr>
              </thead>
              <tbody>
                {compare.rows.map((r) => {
                  const d = r.b - r.a;
                  return (
                    <tr key={r.id}>
                      <td><Swatch color={colors[r.id as keyof typeof colors]} /> {CULTURE_BY_ID[r.id as keyof typeof CULTURE_BY_ID].label}</td>
                      <td className="num">{fmtHa(r.a)}</td>
                      <td className="num">{fmtHa(r.b)}</td>
                      <td className="num">
                        <span className={`dash-delta ${d > 0 ? 'dash-delta--up' : d < 0 ? 'dash-delta--down' : 'dash-delta--flat'}`}>
                          {d > 0 ? <ArrowUpRight size={14} /> : d < 0 ? <ArrowDownRight size={14} /> : null}
                          {d === 0 ? '—' : fmtHa(Math.abs(d))}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Couverture et qualité par commune */}
        <section className="dash-extra-card" style={{ marginTop: 4 }}>
          <div className="dash-extra-card__head">
            <div className="dash-extra-card__title-group">
              <span className="dash-extra-card__icon"><MapPin size={16} /></span>
              <h2 className="dash-extra-card__title">Couverture et qualité par commune</h2>
            </div>
            <p className="dash-extra-card__sub">{nf(communeRows.length)} communes affichées</p>
          </div>
          <div className="tablewrap">
            <table className="table dash-table" style={{ width: '100%' }}>
              <thead>
                <tr>
                  <th>Commune</th>
                  <th>Couverture</th>
                  <th className="num">Parcelles</th>
                  <th className="num">Superficie</th>
                  <th className="num">Incertaines</th>
                </tr>
              </thead>
              <tbody>
                {communeRows.map(({ c, n, ha, unc }) => (
                  <tr key={c.id}>
                    <td>{c.name}</td>
                    <td>
                      {c.coverage === 'analysee' ? <Badge tone="ok">Analysée</Badge>
                        : c.coverage === 'partielle' ? <Badge tone="warn">Partielle</Badge>
                          : <Badge tone="muted">Aucune donnée</Badge>}
                    </td>
                    <td className="num">{n ? nf(n) : '—'}</td>
                    <td className="num">{n ? fmtHa(ha) : '—'}</td>
                    <td className="num">{n ? `${nf(unc)} (${((unc / n) * 100).toFixed(0)} %)` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
