// Leitura da previsão: texto gerado a partir dos dados disponíveis, de forma conservadora.
// Regras (resumo): começa pelo hoje; separa chuva observada de prevista; só cita "chuva intensa" com dado
// que sustente; nunca converte mm de chuva em previsão de enchente; nunca classifica enchente; admite
// incerteza quando faltam dados hidrológicos. Função pura (sem React) para poder ser testada.

export interface ModelsInput {
  region: 'nas cabeceiras' | 'no Vale';
  /** mm em 72h por modelo (null = sem dado) */
  ecmwf: number | null;
  icon: number | null;
  gfs: number | null;
  /** Modelo com vantagem clara na avaliação contra a chuva medida; null = histórico insuficiente */
  best: 'ecmwf' | 'icon' | 'gfs' | null;
}
const MODEL_NAME = { ecmwf: 'europeu', icon: 'alemão', gfs: 'americano' } as const;

export type RiverTrend = 'subindo' | 'descendo' | 'estavel';

export interface OutlookInput {
  cityName: string;
  /** 'hoje' | 'amanhã' | 'sexta-feira (03/10)' — rótulo do dia selecionado */
  dayWhen: string;
  isToday: boolean;
  /** Índice do dia selecionado (0 = hoje) */
  dayIdx: number;
  /** Rótulo da condição do dia ('Ensolarado', 'Nublado', 'Chuva fraca'...) vindo dos mesmos ícones da tela */
  dayCondition: string;
  /** Chuva prevista no Vale para o dia (se hoje, só a parte que ainda vai acontecer) */
  valeDayMm: number;
  /** Trecho do dia com mais chuva, ex.: 'à tarde' (vazio se não houver) */
  periods: string[];
  /** Maior volume previsto em 1 hora no dia (mm/h) */
  maxHourMm: number | null;
  /** Previsão agregada das próximas 72h nas cabeceiras (mm); null se indisponível */
  headF72: number | null;
  /** Previsão para as próximas 72h no Vale (mm); null se indisponível */
  valeF72: number | null;
  /** Chuva medida nas últimas 24h no Vale e nas cabeceiras (mm) */
  valeR24: number | null;
  headR24: number | null;
  /** Há pluviômetro medindo (ANA) nas cabeceiras? */
  headMeasured: boolean;
  /** Tendência do rio na cidade selecionada */
  cityTrend: RiverTrend | null;
  /** Tendência média das estações de cabeceira */
  headTrend: RiverTrend | null;
  /** Solo saturado? (null = sem dado) */
  soilSaturated: boolean | null;
  /** Previsão por modelo (72h) na região mais relevante; ausente se o coletor de modelos ainda não tem dados */
  models?: ModelsInput | null;
  /** Indicação meteorológica real de temporal (nenhuma fonte hoje fornece; fica false) */
  thunderstormSignal?: boolean;
}

const fmt = (x: number) => `${x.toFixed(1).replace('.', ',')} mm`;
// ≥ 8 mm em 1 hora já é chuva forte (classificação usual de intensidade); é o único dado horário que temos
const HEAVY_HOURLY_MM = 8;
// Abaixo disso, considera-se que não há chuva significativa
const SIGNIFICANT_MM = 5;

// Variações de frase determinísticas (mesmo dia/dado = mesmo texto, sem piscar a cada render)
const pick = (opts: string[], seed: number) => opts[Math.abs(Math.floor(seed)) % opts.length];

export function buildForecastOutlook(i: OutlookInput): string {
  const seed = i.dayIdx + Math.round(i.valeDayMm) + Math.round(i.headF72 ?? 0);
  const paras: string[] = [];

  // ---------- Parágrafo 1: o dia selecionado (hoje começa sempre por aqui) ----------
  const dryDay = i.valeDayMm < SIGNIFICANT_MM;
  const sunny = /ensolarado|céu limpo|sol entre/i.test(i.dayCondition);
  const lead = i.isToday ? 'Hoje' : i.dayWhen.charAt(0).toUpperCase() + i.dayWhen.slice(1);
  const restOf = i.isToday ? ' no restante do dia' : '';
  let p1: string;
  if (dryDay) {
    p1 = sunny
      ? pick(
          [
            `${lead}, o tempo permanece firme em ${i.cityName}, sem previsão de chuva significativa${restOf}.`,
            `A previsão para ${i.dayWhen} indica predomínio de sol${restOf}, com pouca ou nenhuma precipitação.`,
            `O cenário para ${i.dayWhen} é de estabilidade, sem volumes relevantes de chuva previstos${restOf}.`
          ],
          seed
        )
      : `${lead}, a previsão não indica chuva significativa${restOf} em ${i.cityName} (${fmt(i.valeDayMm)}), com tempo ${i.dayCondition.toLowerCase()}.`;
  } else {
    const when = i.periods.length ? `, principalmente ${i.periods.join(' e ')}` : '';
    p1 = `${lead} há previsão de chuva em ${i.cityName}, com volume estimado de ${fmt(i.valeDayMm)}${when}.`;
    if (i.maxHourMm !== null && i.maxHourMm >= HEAVY_HOURLY_MM) {
      p1 += ` Em algum horário, o modelo projeta chuva forte (até ${fmt(i.maxHourMm)} em 1 hora).`;
    }
  }
  if (i.isToday && (i.valeR24 !== null && i.valeR24 >= 5)) {
    p1 += ` Nas últimas 24 horas foram registrados ${fmt(i.valeR24)} em ${i.cityName}.`;
  }
  paras.push(p1);

  // ---------- Parágrafo 2: próximos dias (só aparece no dia atual ou quando há dado agregado) ----------
  const headF = i.headF72;
  const valeF = i.valeF72;
  const peak = Math.max(headF ?? 0, valeF ?? 0);
  if (i.dayIdx <= 2 && (headF !== null || valeF !== null)) {
    let p2: string;
    if (peak < SIGNIFICANT_MM) {
      p2 = `Para os próximos dias, os modelos não indicam chuva relevante${headF !== null ? ', nem no Vale nem nas cabeceiras' : ''} nas próximas 72 horas.`;
    } else {
      // Região: só afirmamos "cabeceiras" ou "Vale" quando a diferença nos dados é clara; senão, sem região
      let region = '';
      if (headF !== null && valeF !== null) {
        if (headF >= valeF * 1.5 && headF - valeF >= 5) region = `, com os maiores volumes previstos nas cabeceiras (${fmt(headF)}, contra ${fmt(valeF)} no Vale)`;
        else if (valeF >= headF * 1.5 && valeF - headF >= 5) region = `, com os maiores volumes previstos no Vale (${fmt(valeF)}, contra ${fmt(headF)} nas cabeceiras)`;
        else region = `, com valores parecidos nas cabeceiras (${fmt(headF)}) e no Vale (${fmt(valeF)})`;
      } else if (headF !== null) region = `, previstos para as cabeceiras`;
      else region = `, previstos para o Vale`;
      p2 = `Para os próximos dias, os modelos projetam acumulados que podem chegar a ${fmt(peak)} em 72 horas${region}.`;
      if (i.dayCondition && dryDay && i.isToday) p2 = p2.replace('Para os próximos dias', 'Para os dias seguintes');
    }
    if (i.thunderstormSignal) p2 += ' Os dados meteorológicos também apontam possibilidade de temporais em pontos da região.';
    paras.push(p2);
  }

  // ---------- Modelos (europeu, alemão, americano): acordo, ou divergência e qual seguir ----------
  const m = i.models;
  if (m && i.dayIdx <= 2) {
    const vals = (Object.keys(MODEL_NAME) as (keyof typeof MODEL_NAME)[]).map((k) => ({ k, v: m[k] })).filter((x): x is { k: keyof typeof MODEL_NAME; v: number } => typeof x.v === 'number');
    if (vals.length >= 2) {
      const lo = Math.min(...vals.map((x) => x.v));
      const hi = Math.max(...vals.map((x) => x.v));
      if (hi >= SIGNIFICANT_MM) {
        const agree = hi - lo <= Math.max(5, hi * 0.3);
        const names = vals.map((x) => MODEL_NAME[x.k]);
        const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}` : names[0];
        const range = `de ${fmt(lo)} a ${fmt(hi)} em 72 horas`;
        const bestVal = m.best ? m[m.best] : null;
        if (agree) paras.push(`Os modelos ${list} estão em linha ${m.region}: ${lo === hi ? fmt(lo) : `entre ${fmt(lo)} e ${fmt(hi)}`} em 72 horas.`);
        else if (m.best && typeof bestVal === 'number') paras.push(`Os modelos divergem ${m.region} (${range}). Seguimos o modelo ${MODEL_NAME[m.best]}, que foi o que mais se aproximou da chuva medida nas últimas semanas e projeta ${fmt(bestVal)}.`);
        else paras.push(`Os modelos divergem ${m.region} (${range}). Ainda não há histórico suficiente para saber qual deles acompanha melhor a chuva medida na região; esse acompanhamento está em andamento.`);
      }
    }
  }

  // ---------- Parágrafo 3: leitura hidrológica (separada da meteorológica) ----------
  const rain = peak >= SIGNIFICANT_MM;
  const cityT = i.cityTrend;
  const headT = i.headTrend;
  let p3 = '';
  if (cityT === null && headT === null) {
    p3 = rain
      ? 'Os modelos indicam chuva, mas os dados hidrológicos atuais ainda não permitem projetar o comportamento do rio com segurança.'
      : '';
  } else if (cityT === 'subindo' && headT === 'subindo' && rain) {
    p3 = `Os níveis em ${i.cityName} e nas cabeceiras apresentam elevação enquanto novos volumes de chuva são previstos. A combinação desses fatores merece acompanhamento nas próximas atualizações.`;
  } else if (cityT === 'subindo' || headT === 'subindo') {
    const who = cityT === 'subindo' && headT !== 'subindo' ? `em ${i.cityName}` : headT === 'subindo' && cityT !== 'subindo' ? 'nas cabeceiras' : `em ${i.cityName} e nas cabeceiras`;
    p3 = `Os níveis ${who} apresentam elevação neste momento${rain ? ', e há chuva prevista nos próximos dias' : ''}. A situação permanece em acompanhamento.`;
  } else if (cityT === 'descendo' && headT !== null) {
    p3 = rain
      ? `Apesar da chuva prevista, os níveis observados permanecem em queda${headT === 'estavel' ? ' e as cabeceiras estão estáveis' : ' e as cabeceiras também descem'}. A evolução dependerá principalmente da chuva que efetivamente ocorrer ${headF !== null ? 'nas cabeceiras' : 'na região'}.`
      : `Os níveis observados permanecem em queda${headT === 'estavel' ? ', com as cabeceiras estáveis' : ', e as cabeceiras também descem'}. Neste momento, os dados não indicam elevação do rio.`;
  } else if (rain) {
    p3 = `A chuva prevista poderá influenciar os níveis do Taquari, mas a resposta do rio depende da chuva efetivamente registrada${headT === null ? ' (sem leitura recente das cabeceiras)' : ''}.`;
  }
  if (rain && i.soilSaturated === true && p3) p3 += ' O solo já está saturado, o que tende a favorecer o escoamento da chuva para o rio.';
  if (p3) paras.push(p3);

  // ---------- Fechamento: há dados suficientes? ----------
  // Suficiente = tendência do rio (cidade E cabeceiras) + chuva observada (cidade ou cabeceiras).
  // Sim → leitura baseada nos dados; não → "cenário em acompanhamento". Nunca vira previsão de enchente.
  const hasObserved = i.valeR24 !== null || i.headR24 !== null;
  const sufficient = cityT !== null && headT !== null && hasObserved;
  if (rain) {
    if (sufficient) {
      const obs = i.headR24 !== null ? `${fmt(i.headR24)} nas cabeceiras${i.headMeasured ? ' (pluviômetros)' : ' (estimativa)'}` : `${fmt(i.valeR24 as number)} em ${i.cityName}`;
      paras.push(`Nas últimas 24 horas, a chuva registrada foi de ${obs}. Os dados disponíveis não bastam para estimar o efeito da chuva prevista sobre o nível do rio; o cenário segue em acompanhamento nas próximas atualizações. Estimativa do modelo, sujeita a mudança.`);
    } else {
      paras.push('Ainda não há dados suficientes para estimar com segurança o impacto da chuva prevista sobre o nível do rio. O cenário permanece em acompanhamento. Estimativa do modelo, sujeita a mudança a cada atualização.');
    }
  }
  return paras.join('\n\n');
}

export function trendOfRate(rate: number | null | undefined, threshold = 0.02): RiverTrend | null {
  if (typeof rate !== 'number' || isNaN(rate)) return null;
  return rate > threshold ? 'subindo' : rate < -threshold ? 'descendo' : 'estavel';
}
