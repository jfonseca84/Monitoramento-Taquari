import React, { useEffect, useRef, useState } from 'react';
import { HardDriveDownload } from 'lucide-react';
import { fetchCoverage, type CoverageRow } from '../centro-analises/api';
import { fetchRiverFlow, type RiverFlowReading } from '../data/riverFlowData';
import type { DamFlow } from '../data/damsData';

/**
 * Tela que o público vê no lugar do Centro de Análises enquanto ele é restrito ao administrador.
 * Mostra que o site está coletando e gravando dados (números reais vindos do arquivo do site) e que os painéis estão em construção.
 * Tudo é CSS e um contador simples: nenhuma biblioteca. Se os números não carregarem, a animação continua e os números ficam de fora.
 */

const SOURCES: { key: string; label: string; tables: string[]; color: string }[] = [
  { key: 'niveis', label: 'Nível dos rios', tables: ['river_levels'], color: '#3B9BF0' },
  { key: 'chuva', label: 'Chuva medida e solo', tables: ['weather_readings'], color: '#22D3EE' },
  { key: 'vazao', label: 'Vazão da ANA', tables: ['river_flow_readings'], color: '#7DCB9A' },
  { key: 'barragens', label: 'Barragens', tables: ['dam_levels'], color: '#F2A65A' },
  { key: 'horaria', label: 'Previsão por hora', tables: ['weather_forecasts', 'weather_model_forecasts'], color: '#A78BFA' },
  { key: 'diaria', label: 'Previsão diária por modelo', tables: ['weather_model_snapshots', 'rain_forecast_runs', 'rain_forecast_archive'], color: '#E9C145' },
];

const STEPS = [
  { title: 'Coletando', text: 'Leituras e previsões chegam o dia todo', state: 'on' },
  { title: 'Gravando', text: 'Tudo é guardado, sem apagar o passado', state: 'on' },
  { title: 'Analisando', text: 'Os cálculos estão sendo testados com os dados reais', state: 'work' },
  { title: 'Painéis', text: 'Em construção, abrem quando estiverem confiáveis', state: 'wait' },
] as const;

const nf = new Intl.NumberFormat('pt-BR');

/** Conta de 0 até o valor, uma vez, quando ele chega */
function useCountUp(target: number | null, ms = 1900): number {
  const [v, setV] = useState(0);
  const done = useRef(false);
  useEffect(() => {
    if (target === null || done.current) return;
    done.current = true;
    const t0 = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / ms);
      setV(Math.round(target * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return target === null ? 0 : v;
}

function Counter({ value, className }: { value: number | null; className?: string }) {
  const v = useCountUp(value);
  return <span className={className}>{value === null ? '—' : nf.format(v)}</span>;
}

const CSS = `
@keyframes cfa-zoom{from{transform:scale(1.04)}to{transform:scale(1.14)}}
@keyframes cfa-spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}
@keyframes cfa-flow{0%{left:-45%;opacity:0}10%{opacity:1}85%{opacity:1}100%{left:100%;opacity:0}}
@keyframes cfa-pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.45;transform:scale(.8)}}
@keyframes cfa-ring{0%{transform:scale(.6);opacity:.55}100%{transform:scale(1.9);opacity:0}}
@keyframes cfa-rise{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
@keyframes cfa-scan{0%{transform:translateX(-100%)}100%{transform:translateX(100%)}}
@keyframes cfa-blink{0%,49%{opacity:1}50%,100%{opacity:0}}
@keyframes cfa-bar{0%{transform:scaleX(.08)}100%{transform:scaleX(1)}}
.cfa-rise{animation:cfa-rise .6s cubic-bezier(.2,.7,.2,1) both}
`;

/** O mesmo ícone "Dados" do menu do Centro de Análises (disco gravando, com o anel ciano girando), em tamanho grande */
function Database({ color }: { color: string }) {
  return (
    <div className="relative flex shrink-0 flex-col items-center justify-center gap-1.5">

      <span className="relative flex h-[96px] w-[96px] items-center justify-center [@media(max-height:700px)]:h-[76px] [@media(max-height:700px)]:w-[76px]" aria-hidden>
        <span className="absolute inset-0 rounded-full"
          style={{
            animation: 'cfa-spin 1.6s linear infinite',
            background: 'conic-gradient(from 0deg, transparent 0 25%, rgba(34,211,238,0.45) 60%, #22D3EE 100%)',
            WebkitMask: 'radial-gradient(farthest-side, transparent calc(100% - 6px), #000 calc(100% - 5.5px))',
            mask: 'radial-gradient(farthest-side, transparent calc(100% - 6px), #000 calc(100% - 5.5px))',
          }} />
        <span className="flex h-[66px] w-[66px] items-center justify-center rounded-full bg-[#22D3EE]/20 text-[#22D3EE] [@media(max-height:700px)]:h-[52px] [@media(max-height:700px)]:w-[52px]">
          <HardDriveDownload className="h-[36px] w-[36px] [@media(max-height:700px)]:h-[28px] [@media(max-height:700px)]:w-[28px]" strokeWidth={2.3} />
        </span>
      </span>
      <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-cyan-200/80">Gravando<span style={{ animation: 'cfa-blink 1s steps(1) infinite' }}>_</span></span>
    </div>
  );
}

/** Leituras reais que passam pelas linhas: níveis (lista de cidades), chuva e vazão (ANA) e barragens. Sem dado, a linha usa um texto fixo e verdadeiro. */
function buildChips(cities: any[], flows: RiverFlowReading[], dams: DamFlow[]): Record<string, string[]> {
  const fmt = (v: number, d = 2) => v.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
  const lv = cities.filter((c) => typeof c?.current_level === 'number' && c.status_level !== undefined).map((c) => `${c.name} ${fmt(c.current_level)} m`);
  const rain = flows.filter((f) => typeof f.chuvaMm === 'number').map((f) => `${f.cityName} ${fmt(f.chuvaMm as number, 1)} mm`);
  const flow = flows.filter((f) => typeof f.vazaoM3s === 'number').map((f) => `${f.cityName} ${Math.round(f.vazaoM3s as number).toLocaleString('pt-BR')} m³/s`);
  const dam = dams.filter((d) => typeof d.vazaoM3s === 'number').map((d) => `${d.name} ${fmt(d.vazaoM3s as number, 0)} m³/s`);
  return {
    niveis: lv, chuva: rain, vazao: flow, barragens: dam,
    horaria: ['ECMWF · 72 h', 'ICON · 72 h', 'GFS · 72 h'],
    diaria: ['Rodada de 6 em 6 h', 'Total do dia por modelo', 'Guardada sem apagar'],
  };
}

/** Uma leitura que atravessa a linha; a cada travessia troca para a próxima da lista (nunca troca com o texto à vista) */
function Chip({ list, color, seed, delay }: { key?: React.Key; list: string[]; color: string; seed: number; delay: number }) {
  const [n, setN] = useState(0);
  if (!list.length) return null;
  return (
    <span aria-hidden onAnimationIteration={() => setN((v) => v + 1)} className="absolute top-1/2 -translate-y-1/2 whitespace-nowrap rounded-full px-2.5 py-[3px] text-[11px] font-semibold tabular-nums sm:text-[12px]"
      style={{ background: `color-mix(in srgb, ${color} 22%, transparent)`, color: `color-mix(in srgb, ${color} 55%, #fff)`, animation: `cfa-flow 5.4s linear ${delay.toFixed(1)}s infinite` }}>
      {list[(seed + n) % list.length]}
    </span>
  );
}

export const CentroForaDoAr: React.FC<{ cities?: any[]; damFlows?: DamFlow[] }> = ({ cities = [], damFlows = [] }) => {
  const [flows, setFlows] = useState<RiverFlowReading[]>([]);
  useEffect(() => {
    let alive = true;
    fetchRiverFlow().then((r) => alive && setFlows(Array.isArray(r) ? r : [])).catch(() => {});
    return () => { alive = false; };
  }, []);
  const chips = buildChips(cities, flows, damFlows);
  const [rows, setRows] = useState<CoverageRow[] | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    fetchCoverage().then((r) => alive && setRows(r)).catch(() => alive && setRows(null));
    return () => { alive = false; };
  }, []);

  const count = (tables: string[]): number | null => {
    if (!rows) return null;
    let sum = 0, any = false;
    for (const t of tables) {
      const r = rows.find((x) => x.table === t);
      if (r && r.available && typeof r.rows === 'number') { sum += r.rows; any = true; }
    }
    return any ? sum : null;
  };
  const perSource = SOURCES.map((s) => ({ ...s, n: count(s.tables) }));
  const total = rows ? perSource.reduce((a, s) => a + (s.n ?? 0), 0) || null : null;
  const lastAt = rows ? rows.map((r) => (r.lastAt ? new Date(r.lastAt).getTime() : 0)).reduce((a, b) => Math.max(a, b), 0) : 0;

  return (
    <div className="mx-auto flex w-full max-w-[1480px] items-stretch px-4 py-5 lg:h-[calc(100dvh-128px)] lg:py-4 sm:px-6" role="status" aria-live="polite">
      <style>{CSS}</style>
      {/* foto de Lajeado (a mesma da página inicial) no fundo da tela, atrás do cartão, bem discreta e com zoom muito lento */}
      <div aria-hidden className="pointer-events-none fixed inset-x-0 bottom-0 top-14 z-0 overflow-hidden bg-[#0F1822]">
        <div className="absolute inset-0 bg-cover bg-center opacity-[.42]" style={{ backgroundImage: "url('/images/hero-lajeado-normal-atencao.jpg?v=20261108c')", animation: 'cfa-zoom 30s ease-in-out infinite alternate' }} />
        <div className="absolute inset-0" style={{ background: 'radial-gradient(ellipse at center,rgba(15,24,34,.35) 0%,rgba(15,24,34,.8) 100%)' }} />
      </div>
      <div className="relative z-[1] flex w-full flex-col overflow-hidden rounded-[22px] border border-white/10 text-white shadow-[0_20px_60px_-30px_rgba(0,0,0,.7)]" style={{ background: 'linear-gradient(160deg,rgba(15,24,34,.8) 0%,rgba(27,34,43,.74) 55%,rgba(18,48,63,.76) 100%)', backdropFilter: 'blur(2px)' }}>
        {/* feixe de luz que passa devagar pelo cartão */}
        <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0 w-1/2 opacity-[.07]" style={{ background: 'linear-gradient(90deg,transparent,#fff,transparent)', animation: 'cfa-scan 7s linear infinite' }} />

        <div className="relative flex items-center justify-between gap-4 px-5 pb-[clamp(12px,2.4vh,28px)] pt-[clamp(16px,2.8vh,36px)] [@media(max-height:700px)]:pb-2.5 [@media(max-height:700px)]:pt-3 sm:px-8">
          <div className="min-w-0">
          <div className="cfa-rise inline-flex items-center gap-2 rounded-full border border-cyan-300/30 bg-cyan-300/10 px-3 py-1 text-[11px] font-extrabold uppercase tracking-[0.14em] text-cyan-200">
            <span className="h-2 w-2 rounded-full bg-cyan-300" style={{ animation: 'cfa-pulse 1.4s ease-in-out infinite' }} />
            Coletando e gravando dados agora
          </div>
          <h1 className="cfa-rise mt-3 text-[28px] font-extrabold leading-[1.1] tracking-[-0.01em] sm:text-[clamp(34px,5.4vh,60px)] [@media(max-height:700px)]:sm:text-[28px]" style={{ animationDelay: '.08s' }}>
            Centro de Análises <span className="text-cyan-300">em construção</span>
          </h1>
          <p className="cfa-rise mt-2 max-w-[980px] text-[14px] leading-relaxed text-slate-300 sm:text-[clamp(15px,2.1vh,19px)] [@media(max-height:700px)]:sm:text-[13.5px] [@media(max-height:700px)]:sm:leading-snug" style={{ animationDelay: '.16s' }}>
            Estamos reunindo e guardando as leituras dos rios, a chuva medida, as vazões, as barragens e as previsões de cada rodada.
            Quanto mais dados guardados, melhores e mais confiáveis ficam as análises. Os painéis abrem quando estiverem prontos.
          </p>
          </div>
          <div className="hidden shrink-0 sm:block sm:mr-[clamp(16px,5.2vw,100px)]"><Database color="#22D3EE" /></div>
        </div>

        <div className="relative grid grid-cols-1 border-t border-white/10 lg:flex-1 lg:grid-cols-2">
          {/* Fluxo: fontes de dados -> arquivo */}
          <div className="flex flex-col justify-center py-3 pl-5 pr-2 [@media(max-height:700px)]:py-2 sm:pl-8 sm:pr-2 lg:border-r lg:border-white/10">
            <div className="flex items-stretch gap-2">
              <div className="grid min-w-0 flex-1 grid-cols-1 gap-2 lg:gap-[clamp(6px,1.7vh,20px)] [@media(max-height:700px)]:lg:gap-1.5">
                {perSource.map((s, i) => (
                  <div key={s.key} className="flex min-w-0 items-center gap-3">
                    <div className="flex w-[150px] shrink-0 items-center gap-2 text-[12.5px] font-bold text-slate-100 sm:w-[200px] sm:text-[clamp(13px,1.9vh,17px)]">
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: s.color, boxShadow: `0 0 10px ${s.color}` }} />
                      <span className="truncate">{s.label}</span>
                    </div>
                    <div className="relative h-[26px] min-w-0 flex-1 overflow-hidden">
                      <span aria-hidden className="absolute inset-x-0 top-1/2 h-[2px] -translate-y-1/2 rounded-full bg-white/10" />
                      {[0, 1].map((k) => <Chip key={k} list={chips[s.key] ?? []} color={s.color} seed={i * 3 + k * 5} delay={i * 0.6 + k * 2.7} />)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Números reais do arquivo */}
          <div className="flex flex-col justify-center border-t border-white/10 bg-black/15 px-5 py-3 [@media(max-height:700px)]:py-2 sm:px-8 lg:border-t-0">
            <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
              <div>
                <div className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-slate-400">Linhas já gravadas</div>
                <Counter value={total} className="text-[36px] font-black leading-none tabular-nums text-white sm:text-[clamp(40px,7vh,88px)] [@media(max-height:700px)]:sm:text-[38px]" />
              </div>
              {lastAt > 0 && (
                <div className="text-[11.5px] text-slate-400">
                  Última gravação: {new Date(lastAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                </div>
              )}
            </div>
            <div className="mt-[clamp(8px,1.8vh,24px)] [@media(max-height:700px)]:mt-1.5 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {perSource.map((s, i) => (
                <div key={s.key} className="cfa-rise rounded-xl border border-white/10 bg-white/[.04] px-3.5 py-[clamp(6px,1.3vh,16px)] [@media(max-height:700px)]:py-1" style={{ animationDelay: `${0.1 + i * 0.07}s`, borderLeft: `3px solid ${s.color}` }}>
                  <Counter value={s.n} className="block text-[20px] font-extrabold tabular-nums leading-tight text-white sm:text-[clamp(22px,3.6vh,40px)] [@media(max-height:700px)]:sm:text-[18px]" />
                  <span className="text-[11px] font-semibold text-slate-400 sm:text-[clamp(11px,1.6vh,15px)]">{s.label}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Etapas */}
        <div className="relative grid grid-cols-2 gap-3 border-t border-white/10 px-5 py-[clamp(10px,1.9vh,24px)] [@media(max-height:700px)]:py-2.5 sm:px-8 lg:grid-cols-4">
          {STEPS.map((st, i) => (
            <div key={st.title} className="cfa-rise" style={{ animationDelay: `${0.2 + i * 0.1}s` }}>
              <div className="mb-2 h-1.5 overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full origin-left rounded-full"
                  style={{
                    background: st.state === 'wait' ? 'transparent' : st.state === 'work' ? 'linear-gradient(90deg,#22D3EE,#3B9BF0)' : '#22D3EE',
                    width: '100%',
                    animation: st.state === 'work' ? 'cfa-bar 2.8s ease-in-out infinite alternate' : undefined,
                  }}
                />
              </div>
              <div className="flex items-center gap-2 text-[13px] font-extrabold sm:text-[clamp(13px,1.9vh,17px)]">
                <span className="h-2 w-2 rounded-full" style={{ background: st.state === 'wait' ? '#64748B' : '#22D3EE', animation: st.state === 'work' ? 'cfa-pulse 1.4s ease-in-out infinite' : undefined }} />
                {st.title}
              </div>
              <p className="mt-0.5 text-[11.5px] leading-snug text-slate-400 sm:text-[clamp(11.5px,1.65vh,15px)] [@media(max-height:620px)]:hidden">{st.text}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
