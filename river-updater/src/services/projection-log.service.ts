import cron, { ScheduledTask } from 'node-cron';
import { SupabaseService } from './supabase.service.js';
import { LoggerService } from '../logs/logger.service.js';

/**
 * Registro e conferência das projeções de nível de Lajeado (método "situações parecidas").
 *  1) Toda hora (minuto 20): refaz a projeção com os dados guardados e grava o que previu para 1, 2, 3, 6, 9 e 12 h à frente.
 *  2) No mesmo ciclo: para as projeções cuja hora já passou, grava o nível que realmente aconteceu e o erro.
 * Só lê river_levels e só escreve em level_projection_log. Qualquer falha é registrada e nunca afeta o resto do worker.
 * O cálculo é o mesmo de src/centro-analises/analogos.ts (cópia: o worker não importa código do site). Se um mudar, mude o outro.
 */
const PREFIX = 'PROJ-LOG';
const HOUR = 3_600_000;
const HORIZON_H = 12;
const MIN_LEVEL = 13.6;
const MIN_CANDIDATE = 12.5;
const K = 8;
const SCALE = { laj: 1.0, laj6: 0.5, muc: 1.5, muc6: 0.8, enc: 1.5, enc6: 0.8 };
const LOGGED_HORIZONS = [1, 2, 3, 6, 9, 12];
const ERR_ANCHORS: [number, number][] = [[0, 0], [3, 0.33], [6, 0.64], [9, 0.95], [12, 1.36]];
const WINDOW_DAYS = 60;
const METHOD = 'analogos';
// Duas linhas de comparação, gravadas na mesma hora para podermos ver depois qual errou menos:
//  'analogos-leitura'  = o que o cartão da página inicial mostra: parte da ÚLTIMA leitura (não da média da hora) e nunca fica abaixo da mínima registrada.
//  'historico-simples' = referência sem cálculo elaborado: o que costumou acontecer no passado quando o rio estava no mesmo nível e caindo/subindo na mesma velocidade.
const METHOD_CARD = 'analogos-leitura';
const METHOD_BASE = 'historico-simples';
const FLOOR_LEVEL = 12.0; // a mínima já registrada em Lajeado é 12,01 m (29/08/2026): o rio não projeta abaixo disso

const errorAt = (h: number): number => {
  for (let i = 1; i < ERR_ANCHORS.length; i++) {
    const [h1, e1] = ERR_ANCHORS[i];
    const [h0, e0] = ERR_ANCHORS[i - 1];
    if (h <= h1) return e0 + ((e1 - e0) * (h - h0)) / (h1 - h0);
  }
  return ERR_ANCHORS[ERR_ANCHORS.length - 1][1];
};

interface Lvl { t: number; level: number }
const hourly = (levels: Lvl[]): Map<number, number> => {
  const sum = new Map<number, { s: number; n: number }>();
  for (const p of levels) {
    if (!(p.level < 40)) continue;
    const k = Math.floor(p.t / HOUR);
    const e = sum.get(k) ?? { s: 0, n: 0 };
    e.s += p.level; e.n += 1; sum.set(k, e);
  }
  return new Map([...sum].map(([k, v]) => [k, v.s / v.n]));
};

export function analogProjectionWorker(lajL: Lvl[], mucL: Lvl[], encL: Lvl[]): { nowK: number; base: number; median: number[] } | null {
  const L = hourly(lajL), M = hourly(mucL), E = hourly(encL);
  if (!L.size) return null;
  const lastK = Math.max(...L.keys());
  const feat = (k: number) => {
    const v = [L.get(k), L.get(k - 6), M.get(k), M.get(k - 6), E.get(k), E.get(k - 6)];
    if (v.some((x) => x === undefined)) return null;
    const [laj, laj0, muc, muc0, enc, enc0] = v as number[];
    return { laj, laj6: laj - laj0, muc, muc6: muc - muc0, enc, enc6: enc - enc0 };
  };
  let nowK = lastK;
  let now = feat(nowK);
  while (!now && lastK - nowK < 3) { nowK--; now = feat(nowK); }
  if (!now || now.laj < MIN_LEVEL) return null;
  const cands: { dist: number; path: number[] }[] = [];
  for (const k of L.keys()) {
    if (k > nowK - HORIZON_H) continue;
    const f = feat(k);
    if (!f || f.laj < MIN_CANDIDATE) continue;
    const path: number[] = [];
    for (let h = 1; h <= HORIZON_H; h++) {
      const v = L.get(k + h);
      if (v === undefined) break;
      path.push(v - f.laj);
    }
    if (path.length < HORIZON_H) continue;
    const d2 = ((now.laj - f.laj) / SCALE.laj) ** 2 + ((now.laj6 - f.laj6) / SCALE.laj6) ** 2 + ((now.muc - f.muc) / SCALE.muc) ** 2
      + ((now.muc6 - f.muc6) / SCALE.muc6) ** 2 + ((now.enc - f.enc) / SCALE.enc) ** 2 + ((now.enc6 - f.enc6) / SCALE.enc6) ** 2;
    cands.push({ dist: Math.sqrt(d2), path });
  }
  if (cands.length < K) return null;
  cands.sort((a, b) => a.dist - b.dist);
  const picked = cands.slice(0, K);
  if (picked.length < 5 || picked[Math.min(picked.length, K) - 1].dist > 4) return null;
  const median = Array.from({ length: HORIZON_H }, (_, i) => {
    const v = picked.map((p) => p.path[i]).sort((a, b) => a - b);
    const m = Math.floor(v.length / 2);
    return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
  });
  return { nowK, base: now.laj, median };
}

/** Referência simples: mediana do que aconteceu depois, em horas passadas com nível e velocidade de variação parecidos */
export function historicoSimplesWorker(lajL: Lvl[]): { nowK: number; base: number; median: number[]; n: number } | null {
  const L = hourly(lajL);
  if (!L.size) return null;
  const lastK = Math.max(...L.keys());
  let nowK = lastK;
  const feat = (k: number) => {
    const a = L.get(k), p1 = L.get(k - 1), p3 = L.get(k - 3);
    return a === undefined || p1 === undefined || p3 === undefined ? null : { l: a, past1: a - p1, past3: a - p3 };
  };
  let now = feat(nowK);
  while (!now && lastK - nowK < 3) { nowK--; now = feat(nowK); }
  if (!now || now.l < MIN_LEVEL) return null;
  for (const tol of [{ lv: 1.0, p3: 0.13, p1: 0.05 }, { lv: 1.5, p3: 0.2, p1: 0.08 }]) {
    const paths: number[][] = [];
    for (const k of L.keys()) {
      if (k > nowK - HORIZON_H) continue;
      const f = feat(k);
      if (!f || Math.abs(f.l - now.l) > tol.lv || Math.abs(f.past3 - now.past3) > tol.p3 || Math.abs(f.past1 - now.past1) > tol.p1) continue;
      const path: number[] = [];
      for (let h = 1; h <= HORIZON_H; h++) { const v = L.get(k + h); if (v === undefined) break; path.push(v - f.l); }
      if (path.length === HORIZON_H) paths.push(path);
    }
    if (paths.length >= 10) {
      const median = Array.from({ length: HORIZON_H }, (_, i) => {
        const v = paths.map((p) => p[i]).sort((a, b) => a - b);
        const m = Math.floor(v.length / 2);
        return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
      });
      return { nowK, base: now.l, median, n: paths.length };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------------------
// Método estendido ("analogos-chuva"): igual ao de situações parecidas, mas também compara a chuva das 24 h anteriores e a chuva
// das 24 h seguintes. No passado, a "chuva seguinte" é a que realmente caiu; hoje, é a PREVISTA pelos modelos. Horizontes de 24, 48 e 72 h.
// O erro desta previsão ainda não foi medido: por isso ela só é registrada e conferida, e o painel mostra o erro que ela de fato tiver.
const EXT_METHOD = 'analogos-chuva';
const EXT_HORIZON = 72;
const EXT_LOGGED = [24, 48, 72];
const EXT_WINDOW_DAYS = 365;
const RAIN_SCALE = 15;

interface Rain { t: number; mm: number }
function hourlyRain(series: Rain[][]): Map<number, number> {
  const sum = new Map<number, { s: number; n: number }>();
  for (const pts of series) {
    const per = new Map<number, number>();
    for (const p of pts) { const k = Math.floor(p.t / HOUR); per.set(k, (per.get(k) ?? 0) + p.mm); }
    for (const [k, v] of per) { const e = sum.get(k) ?? { s: 0, n: 0 }; e.s += v; e.n += 1; sum.set(k, e); }
  }
  return new Map([...sum].map(([k, v]) => [k, v.s / v.n]));
}

export function extendedProjectionWorker(lajL: Lvl[], mucL: Lvl[], encL: Lvl[], rain: Map<number, number>, forecast24h: number): { nowK: number; base: number; median: number[] } | null {
  const L = hourly(lajL), M = hourly(mucL), E = hourly(encL);
  if (!L.size) return null;
  const lastK = Math.max(...L.keys());
  const sumRain = (k0: number, k1: number): number | null => { let s = 0; for (let k = k0; k <= k1; k++) { const v = rain.get(k); if (v === undefined) return null; s += v; } return s; };
  const feat = (k: number) => {
    const v = [L.get(k), L.get(k - 6), M.get(k), M.get(k - 6), E.get(k), E.get(k - 6)];
    if (v.some((x) => x === undefined)) return null;
    const p24 = sumRain(k - 23, k);
    if (p24 === null) return null;
    const [laj, laj0, muc, muc0, enc, enc0] = v as number[];
    return { laj, laj6: laj - laj0, muc, muc6: muc - muc0, enc, enc6: enc - enc0, p24 };
  };
  let nowK = lastK;
  let now = feat(nowK);
  while (!now && lastK - nowK < 3) { nowK--; now = feat(nowK); }
  if (!now || now.laj < MIN_LEVEL) return null;
  const cands: { dist: number; path: number[] }[] = [];
  for (const k of L.keys()) {
    if (k > nowK - EXT_HORIZON) continue;
    const f = feat(k);
    if (!f || f.laj < MIN_CANDIDATE) continue;
    const n24 = sumRain(k + 1, k + 24);
    if (n24 === null) continue;
    const path: number[] = [];
    for (let h = 1; h <= EXT_HORIZON; h++) {
      const v = L.get(k + h);
      if (v === undefined) break;
      path.push(v - f.laj);
    }
    if (path.length < EXT_HORIZON) continue;
    const d2 = ((now.laj - f.laj) / SCALE.laj) ** 2 + ((now.laj6 - f.laj6) / SCALE.laj6) ** 2 + ((now.muc - f.muc) / SCALE.muc) ** 2
      + ((now.muc6 - f.muc6) / SCALE.muc6) ** 2 + ((now.enc - f.enc) / SCALE.enc) ** 2 + ((now.enc6 - f.enc6) / SCALE.enc6) ** 2
      + ((now.p24 - f.p24) / RAIN_SCALE) ** 2 + ((forecast24h - n24) / RAIN_SCALE) ** 2;
    cands.push({ dist: Math.sqrt(d2), path });
  }
  if (cands.length < K) return null;
  cands.sort((a, b) => a.dist - b.dist);
  const picked = cands.slice(0, K);
  if (picked.length < 5 || picked[Math.min(picked.length, K) - 1].dist > 5) return null;
  const median = Array.from({ length: EXT_HORIZON }, (_, i) => {
    const v = picked.map((p) => p.path[i]).sort((a, b) => a - b);
    const m = Math.floor(v.length / 2);
    return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
  });
  return { nowK, base: now.laj, median };
}

async function loadRain(cityId: string, sinceIso: string): Promise<Rain[]> {
  const client = SupabaseService.getClient();
  const out: Rain[] = [];
  for (let page = 0; page < 60; page++) {
    const { data, error } = await client.from('weather_readings').select('recorded_at, rain_1h_mm').eq('city_id', cityId).gte('recorded_at', sinceIso).order('recorded_at', { ascending: true }).range(page * 1000, page * 1000 + 999);
    if (error) throw new Error(error.message);
    for (const r of data ?? []) { const t = new Date(r.recorded_at).getTime(); const mm = Number(r.rain_1h_mm); if (Number.isFinite(t) && Number.isFinite(mm)) out.push({ t, mm }); }
    if (!data || data.length < 1000) break;
  }
  return out;
}

/** Chuva prevista (média dos modelos) para as próximas 24 h, média das cidades; null se não houver previsão de pelo menos 20 h em 2 cidades */
async function forecastNext24h(cityIds: string[]): Promise<number | null> {
  const client = SupabaseService.getClient();
  const now = Date.now();
  const perCity: number[] = [];
  for (const id of cityIds) {
    const { data, error } = await client.from('weather_model_forecasts').select('model, forecast_for, precipitation_mm').eq('city_id', id).gte('forecast_for', new Date(now).toISOString()).lte('forecast_for', new Date(now + 24 * HOUR).toISOString()).limit(500);
    if (error) throw new Error(error.message);
    const by = new Map<string, { s: number; n: number }>();
    for (const r of data ?? []) { const mm = Number(r.precipitation_mm); if (!Number.isFinite(mm)) continue; const e = by.get(r.model) ?? { s: 0, n: 0 }; e.s += mm; e.n += 1; by.set(r.model, e); }
    const ok = [...by.values()].filter((e) => e.n >= 20).map((e) => e.s);
    if (ok.length) perCity.push(ok.reduce((a, b) => a + b, 0) / ok.length);
  }
  return perCity.length >= 2 ? perCity.reduce((a, b) => a + b, 0) / perCity.length : null;
}

async function loadLevels(cityId: string, sinceIso: string): Promise<Lvl[]> {
  const client = SupabaseService.getClient();
  const out: Lvl[] = [];
  for (let page = 0; page < 40; page++) {
    const { data, error } = await client.from('river_levels').select('recorded_at, level').eq('city_id', cityId).gte('recorded_at', sinceIso).order('recorded_at', { ascending: true }).range(page * 1000, page * 1000 + 999);
    if (error) throw new Error(error.message);
    for (const r of data ?? []) {
      const t = new Date(r.recorded_at).getTime();
      const level = Number(r.level);
      if (Number.isFinite(t) && Number.isFinite(level)) out.push({ t, level });
    }
    if (!data || data.length < 1000) break;
  }
  return out;
}

export class ProjectionLogService {
  private static task: ScheduledTask | null = null;
  private static running = false;

  public static start(): void {
    if (this.task) return;
    LoggerService.info(PREFIX, 'Registro de projeções de nível agendado (minuto 20 de cada hora)');
    this.task = cron.schedule('20 * * * *', () => { void this.runOnce(); });
    cron.schedule('25 */6 * * *', () => { void this.runExtendedOnce(); });
  }

  public static async runOnce(): Promise<{ logged: number; scored: number }> {
    if (this.running) return { logged: 0, scored: 0 };
    this.running = true;
    try {
      const cities = await SupabaseService.fetchExistingCities();
      const by = new Map(cities.map((c) => [c.slug, c]));
      const laj = by.get('lajeado'), muc = by.get('mucum'), enc = by.get('encantado');
      if (!laj || !muc || !enc) return { logged: 0, scored: 0 };
      const since = new Date(Date.now() - WINDOW_DAYS * 24 * HOUR).toISOString();
      const [lajL, mucL, encL] = await Promise.all([loadLevels(laj.id, since), loadLevels(muc.id, since), loadLevels(enc.id, since)]);
      const logged = await this.log(laj.id, lajL, mucL, encL);
      const scored = await this.score(laj.id, lajL);
      LoggerService.info(PREFIX, `Projeções registradas: ${logged} | conferidas: ${scored}`);
      return { logged, scored };
    } catch (err: any) {
      LoggerService.warn(PREFIX, `Ciclo falhou: ${err?.message || err}`);
      return { logged: 0, scored: 0 };
    } finally {
      this.running = false;
    }
  }

  /** Projeção estendida (24, 48 e 72 h) com a chuva prevista; só registra. Roda a cada 6 h porque usa 1 ano de histórico. */
  public static async runExtendedOnce(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const cities = await SupabaseService.fetchExistingCities();
      const by = new Map(cities.map((c) => [c.slug, c]));
      const laj = by.get('lajeado'), muc = by.get('mucum'), enc = by.get('encantado');
      if (!laj || !muc || !enc) return 0;
      const fc = await forecastNext24h([laj.id, muc.id, enc.id]);
      if (fc === null) { LoggerService.info(PREFIX, 'Projeção estendida: sem previsão de chuva suficiente, nada registrado'); return 0; }
      const since = new Date(Date.now() - EXT_WINDOW_DAYS * 24 * HOUR).toISOString();
      const [lajL, mucL, encL, rl, rm, re] = await Promise.all([loadLevels(laj.id, since), loadLevels(muc.id, since), loadLevels(enc.id, since), loadRain(laj.id, since), loadRain(muc.id, since), loadRain(enc.id, since)]);
      const res = extendedProjectionWorker(lajL, mucL, encL, hourlyRain([rl, rm, re]), fc);
      if (!res) return 0;
      const madeAt = res.nowK * HOUR;
      const rows = EXT_LOGGED.map((h) => ({
        city_id: laj.id, method: EXT_METHOD, made_at: new Date(madeAt).toISOString(), horizon_h: h, target_at: new Date(madeAt + h * HOUR).toISOString(),
        base_level: Math.round(res.base * 100) / 100, predicted: Math.round((res.base + res.median[h - 1]) * 100) / 100, band: null,
      }));
      const { error } = await SupabaseService.getClient().from('level_projection_log').upsert(rows, { onConflict: 'city_id,method,made_at,horizon_h', ignoreDuplicates: true });
      if (error) throw new Error(error.message);
      LoggerService.info(PREFIX, `Projeção estendida registrada (${rows.length} horizontes; chuva prevista 24 h: ${fc.toFixed(1)} mm)`);
      return rows.length;
    } catch (err: any) {
      LoggerService.warn(PREFIX, `Projeção estendida falhou: ${err?.message || err}`);
      return 0;
    } finally {
      this.running = false;
    }
  }

  private static async log(cityId: string, lajL: Lvl[], mucL: Lvl[], encL: Lvl[]): Promise<number> {
    const r2 = (v: number) => Math.round(v * 100) / 100;
    const rows: any[] = [];
    const push = (method: string, nowK: number, base: number, level: (h: number) => number, band: boolean) => {
      const madeAt = nowK * HOUR;
      for (const h of LOGGED_HORIZONS) {
        rows.push({ city_id: cityId, method, made_at: new Date(madeAt).toISOString(), horizon_h: h, target_at: new Date(madeAt + h * HOUR).toISOString(),
          base_level: r2(base), predicted: r2(level(h)), band: band ? r2(errorAt(h)) : null });
      }
    };
    const res = analogProjectionWorker(lajL, mucL, encL);
    if (res) {
      push(METHOD, res.nowK, res.base, (h) => res.base + res.median[h - 1], true);
      // O mesmo cálculo, mas como o cartão mostra: parte da última leitura e respeita a mínima registrada
      const last = lajL.reduce<Lvl | null>((b, p) => (p.level < 40 && (!b || p.t > b.t) ? p : b), null);
      if (last && Date.now() - last.t < 3 * HOUR) push(METHOD_CARD, res.nowK, last.level, (h) => Math.max(FLOOR_LEVEL, last.level + res.median[h - 1]), true);
    }
    const base = historicoSimplesWorker(lajL);
    if (base) push(METHOD_BASE, base.nowK, base.base, (h) => Math.max(FLOOR_LEVEL, base.base + base.median[h - 1]), false);
    if (!rows.length) return 0;
    const { error } = await SupabaseService.getClient().from('level_projection_log').upsert(rows, { onConflict: 'city_id,method,made_at,horizon_h', ignoreDuplicates: true });
    if (error) throw new Error(error.message);
    return rows.length;
  }

  /** Preenche o nível real das projeções cuja hora já passou (só com leituras dessa hora; sem leitura, fica para depois) */
  private static async score(cityId: string, lajL: Lvl[]): Promise<number> {
    const client = SupabaseService.getClient();
    const cutoff = new Date(Date.now() - 45 * 60_000).toISOString();
    const { data, error } = await client.from('level_projection_log').select('id, target_at, predicted').eq('city_id', cityId).is('observed', null).lte('target_at', cutoff).limit(500);
    if (error) throw new Error(error.message);
    const H = hourly(lajL);
    let n = 0;
    for (const r of data ?? []) {
      const obs = H.get(Math.floor(new Date(r.target_at).getTime() / HOUR));
      if (obs === undefined) continue;
      const { error: e2 } = await client.from('level_projection_log').update({ observed: Math.round(obs * 100) / 100, error: Math.round((obs - Number(r.predicted)) * 100) / 100, scored_at: new Date().toISOString() }).eq('id', r.id);
      if (!e2) n++;
    }
    return n;
  }
}
