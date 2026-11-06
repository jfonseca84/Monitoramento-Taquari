import React, { useEffect, useState } from 'react';
import { DamLocation, DamFlow, DamFlowStatus, DamHistoryRow, DAM_LOCATIONS, DAM_STATUS_LABELS, damFlowFmt, damFlowDate, fetchDamFlow, fetchDamHistory } from '../data/damsData';
import { STATUS_COLORS, STATUS_INK, SURFACE_A, SURFACE_B, SECTION_PAD, MUTED } from './homeTheme';
import { useRefreshTick } from '../lib/refreshBus';

// Foto de fundo da barragem (por enquanto só a Castro Alves tem foto); mesmo efeito Ken Burns do hero de Lajeado
const DAM_HERO_PHOTOS: Record<string, string> = {
  'Castro Alves': '/images/hero-castro-alves.webp',
  'Monte Claro': '/images/hero-monte-claro.webp',
  '14 de Julho': '/images/hero-14-de-julho.jpg'
};

const HeroPhoto: React.FC<{ src: string }> = ({ src }) => (
  <div className="hero-bg absolute inset-0 z-0 pointer-events-none overflow-hidden" aria-hidden>
    <img src={src} alt="" className="hero-photo-zoom absolute inset-0 w-full h-full object-cover" />
    <div className="absolute inset-0 bg-[rgb(var(--hero-ov2)/0.66)]" />
    <div className="absolute inset-0" style={{ background: 'linear-gradient(90deg, rgb(var(--hero-ov)/0.98) 0%, rgb(var(--hero-ov)/0.93) 34%, rgb(var(--hero-ov)/0.71) 70%, rgb(var(--hero-ov)/0.4) 100%)' }} />
    <div className="absolute inset-x-0 top-0 h-24" style={{ background: 'linear-gradient(180deg, rgb(var(--hero-top)) 0%, rgb(var(--hero-top)/0.7) 35%, rgb(var(--hero-top)/0) 100%)' }} />
    <div className="absolute inset-x-0 bottom-0 h-16" style={{ background: 'linear-gradient(180deg, rgb(var(--hero-bot)/0) 0%, rgb(var(--hero-bot)/0.9) 100%)' }} />
  </div>
);

interface DamHeroProps {
  selectedDamName: string;
  onSelectDam: (name: string) => void;
}

// Cores/ink do status de vazão: mesma paleta do status do rio (referência estatística, não limite oficial)
const DAM_STATUS_COLOR: Record<DamFlowStatus, string> = {
  normal: STATUS_COLORS.normal,
  elevada: STATUS_COLORS.atencao,
  muito_elevada: STATUS_COLORS.alerta,
  indisponivel: 'var(--hm-line)'
};
const DAM_STATUS_INK: Record<DamFlowStatus, string> = {
  normal: STATUS_INK.normal,
  elevada: STATUS_INK.atencao,
  muito_elevada: STATUS_INK.alerta,
  indisponivel: 'var(--hm-text)'
};

// Mesma referência de 1.000 m³/s usada no status (informada pelo usuário): a barra "cheia" do
// gráfico horário representa esse ponto, como o LevelChart usa a cota de inundação.
const BOLETIM_THRESHOLD_M3S = 1000;
const HOURS_TO_SHOW = 12;
const TZ = 'America/Sao_Paulo';

export const DamHero: React.FC<DamHeroProps> = ({ selectedDamName, onSelectDam }) => {
  const [flows, setFlows] = useState<DamFlow[]>([]);
  const [history, setHistory] = useState<DamHistoryRow[] | null>(null);

  const refreshTick = useRefreshTick();
  useEffect(() => {
    let alive = true;
    fetchDamFlow().then((data) => alive && data.length > 0 && setFlows(data));
    return () => {
      alive = false;
    };
  }, [refreshTick]);

  const dam: DamLocation = DAM_LOCATIONS.find((d) => d.name === selectedDamName) || DAM_LOCATIONS[0];

  useEffect(() => {
    setHistory(null);
  }, [dam.stationCode]);

  useEffect(() => {
    let alive = true;
    fetchDamHistory(dam.stationCode).then((rows) => alive && rows && setHistory(rows));
    return () => {
      alive = false;
    };
  }, [dam.stationCode, refreshTick]);

  const flow = flows.find((f) => f.stationCode === dam.stationCode) || null;
  const status = flow?.status ?? 'indisponivel';
  const ratio = flow?.vazaoM3s && flow?.avgM3s ? flow.vazaoM3s / flow.avgM3s : null;
  const ratioLabel = ratio !== null ? `${ratio >= 1 ? '+' : ''}${Math.round((ratio - 1) * 100)}% da média de 48h` : 'sem média disponível';
  const readingLabel = flow?.recordedAt ? `Leitura da CERAN de ${damFlowDate(flow.recordedAt)}` : 'Sem leitura da CERAN disponível';

  const cards = [
    { label: 'Vazão turbinada', value: `${damFlowFmt(flow?.turbinadaM3s ?? null)} m³/s`, color: 'var(--hm-soft)' },
    { label: 'Vazão vertida', value: `${damFlowFmt(flow?.vertidaM3s ?? null)} m³/s`, color: 'var(--hm-soft)' },
    { label: 'Média (48h)', value: `${damFlowFmt(flow?.avgM3s ?? null)} m³/s`, color: 'var(--hm-soft)' }
  ];

  // "Vazão ao longo do dia": últimas 12 leituras horárias salvas em dam_levels, mais recente primeiro
  const todayKey = new Date().toLocaleDateString('en-CA', { timeZone: TZ });
  const hourlyRows = (history || []).slice(0, HOURS_TO_SHOW).map((r, i, list) => {
    const d = new Date(r.recorded_at);
    const time = d.toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
    const sameDay = d.toLocaleDateString('en-CA', { timeZone: TZ }) === todayKey;
    const label = sameDay ? time : `${d.toLocaleDateString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit' })} ${time}`;
    const older = list[i + 1];
    const delta = older && r.vazao_defluente !== null && older.vazao_defluente !== null ? r.vazao_defluente - older.vazao_defluente : null;
    return { key: r.recorded_at, label, vazao: r.vazao_defluente, delta };
  });
  const toPct = (v: number) => Math.max(0, Math.min(100, (v / BOLETIM_THRESHOLD_M3S) * 100));
  const barColor = (v: number) => (v >= BOLETIM_THRESHOLD_M3S ? STATUS_COLORS.atencao : STATUS_COLORS.normal);

  const heroPhoto = DAM_HERO_PHOTOS[dam.name];

  return (
    <div className="flex flex-col">
      {/* Cabeçalho + vazão: foto de fundo (quando a barragem tem uma) atrás dos dois blocos */}
      <div className={`relative overflow-hidden ${SURFACE_A} [&>*:not(.hero-bg)]:relative [&>*:not(.hero-bg)]:z-[1]`}>
        {heroPhoto && <HeroPhoto src={heroPhoto} />}

        {/* Cabeçalho com o nome da barragem, no mesmo estilo do cabeçalho da cidade (CitySearchHeader) */}
        <div className="flex items-center gap-5 sm:gap-7 py-5 sm:py-[26px] px-5 sm:px-9">
          <h1 className="m-0 text-[32px] sm:text-[50px] font-black tracking-[-0.03em] leading-[1.15] truncate notranslate" translate="no">
            {dam.name}, RS
          </h1>
        </div>

        <section className={`${SECTION_PAD} pt-4 sm:pt-6 pb-12 flex flex-col gap-[30px]`}>
          <div className="text-lg font-light text-[var(--hm-soft)]">
            Vazão da barragem <strong className="font-extrabold text-[var(--hm-text)] notranslate" translate="no">{dam.name}</strong> ({dam.river})
          </div>

          <div className="flex items-start leading-[0.8]">
            <span className="text-[clamp(56px,min(22cqw,20vh),200px)] font-black tracking-[-0.06em]">
              {damFlowFmt(flow?.vazaoM3s ?? null)}
            </span>
            <span className="text-[clamp(24px,min(7.3cqw,6.6vh),68px)] font-extrabold ml-2.5 mt-1.5">m³/s</span>
          </div>

          <div className="flex max-w-[440px] w-full rounded-[4px]">
            <div
              className="flex-1 flex items-center gap-2.5 px-5 py-4 text-sm font-extrabold uppercase tracking-[0.03em] rounded-l-[4px]"
              style={{ backgroundColor: DAM_STATUS_COLOR[status], color: DAM_STATUS_INK[status] }}
            >
              {DAM_STATUS_LABELS[status]}
            </div>
            <div className="flex-1 px-5 py-4 text-sm font-extrabold uppercase tracking-[0.03em] rounded-r-[4px] bg-[var(--hm-chip)] whitespace-nowrap text-[var(--hm-text)]">
              {ratioLabel}
            </div>
          </div>

          <div className={`text-[15px] ${MUTED}`}>{readingLabel}</div>
        </section>
      </div>

      <section className={`${SURFACE_B} ${SECTION_PAD} py-[22px] flex flex-col gap-3.5`}>
        <div className="grid grid-cols-3 gap-1.5 sm:gap-4">
          {cards.map((c) => (
            <div key={c.label} className="flex flex-col gap-0.5 border-l-[3px] pl-1.5 sm:pl-3 min-w-0" style={{ borderLeftColor: DAM_STATUS_COLOR[status] }}>
              <span className="text-[clamp(7px,1.9cqw,12px)] font-semibold text-[var(--hm-soft)] whitespace-nowrap overflow-hidden text-ellipsis">{c.label}</span>
              <span className="text-[clamp(9px,2.8cqw,20px)] font-extrabold tracking-[-0.02em] whitespace-nowrap overflow-hidden text-ellipsis" style={{ color: c.color }}>
                {c.value}
              </span>
            </div>
          ))}
        </div>
        <p className={`text-[11px] leading-snug ${MUTED}`}>
          A vazão (Defluência = turbinada + vertida + remanescente) vem direto do site da CERAN, operadora das usinas, com leitura horária. O status usa 1.000 m³/s como referência — valor indicado pela Prefeitura/Defesa Civil como o ponto em que a CERAN passa a emitir boletins públicos sobre a cheia.
        </p>
      </section>

      <section className={`${SURFACE_A} ${SECTION_PAD} pt-14 pb-14 flex flex-col gap-[30px]`}>
        <div className="leading-[1.2]">
          <div className="text-lg font-light">Vazão ao</div>
          <div className="text-[26px] font-extrabold">Longo do dia</div>
        </div>

        {history === null ? (
          <p className={`text-sm ${MUTED}`}>Carregando leituras...</p>
        ) : hourlyRows.length === 0 ? (
          <p className={`text-sm ${MUTED}`}>
            Ainda não há leituras salvas para esta barragem — a coleta horária a partir do site da CERAN começou recentemente.
          </p>
        ) : (
          <div className="flex flex-col">
            {hourlyRows.map((r) => {
              const up = r.delta !== null && r.delta > 0.5;
              const down = r.delta !== null && r.delta < -0.5;
              return (
                <div
                  key={r.key}
                  className="grid grid-cols-[76px_minmax(0,1fr)_64px_92px] sm:grid-cols-[104px_minmax(0,1fr)_76px_112px] gap-3 sm:gap-4 items-center py-3.5 border-b border-[#333C47]"
                >
                  <span className="text-sm sm:text-base font-extrabold tracking-[-0.02em] whitespace-nowrap">{r.label}</span>
                  <div className="h-1.5 bg-[#38414C] rounded-[3px] overflow-hidden">
                    {r.vazao !== null && <div className="h-full rounded-[3px]" style={{ width: `${toPct(r.vazao)}%`, backgroundColor: barColor(r.vazao) }} />}
                  </div>
                  <span className="text-[13px] font-semibold whitespace-nowrap text-right" style={{ color: up ? '#F2A65A' : '#7DCB9A' }}>
                    {r.delta === null ? '' : `${up ? '▲ +' : down ? '▼ ' : '■ '}${damFlowFmt(Math.abs(r.delta))}`}
                  </span>
                  <span className="text-xl sm:text-2xl font-extrabold tracking-[-0.03em] text-right whitespace-nowrap">
                    {damFlowFmt(r.vazao)} m³/s
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
