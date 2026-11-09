// Mapeamento COMPROVADO de cada estação às fontes de nível e a regra da contingência.
//
// Prioridade: 1) ANA  2) Nível Guaíba (SGB, nivelguaiba)  3) Nível dos Rios (Guerreiros do Humaitá, niveldosrios) — mas SÓ onde
// a mesma régua física está comprovada nas duas fontes. Estação sem correspondência numa fonte não é consultada nela, e nunca se
// usa estação vizinha ou régua diferente como substituta.
//
// Como cada correspondência foi comprovada (consultas de leitura em 2026-11-06):
//  - ANA 86879300 (Estrela): 144 leituras em cm; o JSON lajeado.json do nivelguaiba tem os MESMOS valores nos 97 horários em
//    comum (diferença máxima 0,000 m). A niveldosrios informa o mesmo código (gauge 86879300) para Lajeado. Lajeado, Estrela e
//    Cruzeiro do Sul usam essa régua (decisão do SGB já registrada no código; autorizada em 2026-11-06).
//  - ANA nas outras estações (linhajosejulio, passocarreiro, linhacolombo, passotainhas, barradofao, portomariante, encantado,
//    cachoeiradosul): códigos já usados em produção. As seis primeiras (exceto encantado e cachoeiradosul) NÃO existem no
//    nivelguaiba (HTTP 404) nem na niveldosrios: ficam só com a ANA. Passo Carreiro no SGB/SACE difere 12,6 cm da ANA no mesmo
//    horário: não é a mesma leitura, então não é fonte equivalente.
//  - Nível dos Rios só entra onde ela informa o código ANA da estação e o valor e o horário coincidem com o nivelguaiba.
//    Ela retransmite a ANA (`src: ana`): NÃO é independente da ANA, só é outro caminho de acesso.
//  - Régua diferente por fonte (NÃO equivalentes, uma fonte só): Cachoeira do Sul (ANA 85642000 x 6,08 m x 19,37 m), Porto Alegre
//    (Gasômetro x Cais Mauá), Roca Sales (a niveldosrios devolve a régua de Encantado), Gravataí (2,34 x 1,95 m), Taquara.
//  - Encantado: a niveldosrios já repassou centímetros rotulados como metros; fica fora da cadeia.
//
// NÍVEL ZERO (investigado em 2026-11-06). Na ANA a ausência de medição vem como `<Nivel>` VAZIO ou ausente (2 e 14 leituras em 3 dias, em
// Encantado e Passo Tainhas), nunca como 0: não houve nenhum `<Nivel>0</Nivel>` em ~1.000 leituras brutas de 3 estações, e nenhuma
// leitura zero nos últimos 30 dias de 12 das 13 estações. A única ocorrência (Encantado, 02/11 18:00) é um ponto isolado entre 0,62 m e
// 1,01 m. Portanto zero NÃO é sentinela da ANA e não é rejeitado automaticamente: um rio pode, em tese, chegar a 0,00 m. Critério (etapa 2.3): uma
// leitura exatamente igual a zero só é aceita com DUAS leituras consecutivas da ANA (mesma estação, horários distintos, a anterior também
// zero, no máximo 60 min uma da outra, a anterior recente), lidas da mesma resposta da ANA (sem memória do servidor: sobrevive a reinício).
// Queda real e abrupta não é rejeitada para sempre: confirma no ciclo seguinte. Sem confirmação o zero é descartado, a cadeia segue
// e a última leitura válida é preservada. Campo vazio/ausente nunca é zero; só a ANA confirma.

export type SourceId = 'ana' | 'nivelguaiba' | 'niveldosrios';

export const SOURCE_ORIGIN: Record<SourceId, string> = {
  ana: 'telemetria.ana.gov.br',
  nivelguaiba: 'nivelguaiba.com.br',
  niveldosrios: 'niveldosrios.guerreirosdohumaita.com.br'
};

export const SOURCE_LABEL: Record<SourceId, string> = {
  ana: 'ANA',
  nivelguaiba: 'Nível Guaíba (SGB)',
  niveldosrios: 'Nível dos Rios'
};

/** Texto que o site mostra a partir do `source_origin` gravado na leitura */
export function sourceLabelFromOrigin(origin: string | null | undefined): string | null {
  const o = String(origin || '').toLowerCase();
  if (!o) return null;
  if (o.includes('ana.gov.br')) return SOURCE_LABEL.ana;
  if (o.includes('nivelguaiba')) return SOURCE_LABEL.nivelguaiba;
  if (o.includes('guerreiros') || o.includes('niveldosrios')) return SOURCE_LABEL.niveldosrios;
  return null;
}

export interface Binding {
  source: SourceId;
  /** ANA: código da estação. nivelguaiba: nome do arquivo JSON. niveldosrios: slug na lista de estações. */
  ref: string;
  /** A fonte só retransmite outra (a niveldosrios retransmite a ANA) */
  relayOf?: SourceId;
}

export interface SharedGauge {
  /** Código da estação ANA da régua física */
  code: string;
  /** Nome da régua */
  name: string;
  /** Cidades que usam esta mesma régua */
  members: string[];
}

export interface StationRule {
  chain: Binding[];
  sharedGauge?: SharedGauge;
}

const ESTRELA_GAUGE: SharedGauge = { code: '86879300', name: 'Estrela', members: ['lajeado', 'estrela', 'cruzeirodosul'] };
const ana = (ref: string): Binding => ({ source: 'ana', ref });
const guaiba = (ref: string): Binding => ({ source: 'nivelguaiba', ref });
const rios = (ref: string): Binding => ({ source: 'niveldosrios', ref, relayOf: 'ana' });

export const STATION_RULES: Record<string, StationRule> = {
  // Só ANA (sem correspondência comprovada em outra fonte)
  linhajosejulio: { chain: [ana('86472000')] },
  passocarreiro: { chain: [ana('86500000')] },
  linhacolombo: { chain: [ana('86560000')] },
  passotainhas: { chain: [ana('86160000')] },
  barradofao: { chain: [ana('86780000')] },
  // ANA 86878700 "Arroio do Meio/Lajeado" = Forqueta (Rio Forqueta, operada pela DCRS): 5 em 5 min, em cm; a leitura bate com a rede da Defesa Civil RS (DCRS-00104)
  forqueta: { chain: [ana('86878700')] },
  // Só ANA; valor comprovado como ALTURA de régua (muito abaixo da altitude do terreno), em 07/11/2026
  linhagonzaga: { chain: [ana('87150000')] },
  novapalmira: { chain: [ana('87160000')] },
  valereal: { chain: [ana('87163000')] },
  saovendelino: { chain: [ana('87168000')] },
  arroiocaraa: { chain: [ana('87318000')] },
  altorolante: { chain: [ana('87350000')] },
  portomariante: { chain: [ana('86895000')] },
  cachoeiradosul: { chain: [ana('85642000')] },
  // ANA, depois o mesmo arquivo da régua no nivelguaiba (mesmos valores; niveldosrios fora por já ter vindo em cm rotulado como m)
  encantado: { chain: [ana('86720000'), guaiba('encantado')] },
  // Régua de Estrela compartilhada pelas três cidades (uma consulta serve às três)
  lajeado: { chain: [ana('86879300'), guaiba('lajeado'), rios('lajeado')], sharedGauge: ESTRELA_GAUGE },
  estrela: { chain: [ana('86879300'), guaiba('lajeado'), rios('lajeado')], sharedGauge: ESTRELA_GAUGE },
  cruzeirodosul: { chain: [ana('86879300'), guaiba('lajeado'), rios('lajeado')], sharedGauge: ESTRELA_GAUGE },
  // ANA primeiro (regra: a ANA é sempre a fonte primária; as demais só entram quando a ANA não tem medição válida e atual).
  // Muçum ANA 86510000 e Taquari ANA 86950000 (SGB, altura de régua): mesmos valores do nivelguaiba nos 97 horários em comum (dif. máx. 0,000 m), conferido em 09/11/2026
  mucum: { chain: [ana('86510000'), guaiba('mucum'), rios('mucum')] },
  // Sem ANA direta: nivelguaiba e, onde o valor e o horário coincidem, niveldosrios
  bomretirodosul: { chain: [guaiba('bomretirodosul'), rios('bomretirodosul')] },
  saoleopoldo: { chain: [guaiba('saoleopoldo'), rios('saoleopoldo')] },
  saosebastiaodocai: { chain: [guaiba('saosebastiaodocai'), rios('saosebastiaodocai')] },
  feliz: { chain: [guaiba('feliz'), rios('feliz')] },
  donafrancisca: { chain: [guaiba('donafrancisca'), rios('donafrancisca')] },
  riopardo: { chain: [guaiba('riopardo'), rios('riopardo')] },
  // Só nivelguaiba (a niveldosrios não tem a estação, está desatualizada ou usa outra régua)
  // Santa Tereza ANA 86472600: mesmos valores do nivelguaiba (dif. máx. 0,000 m em 97 horários, 09/11/2026)
  santatereza: { chain: [ana('86472600'), guaiba('santatereza')] },
  rocasales: { chain: [guaiba('rocasales')] },
  gravatai: { chain: [guaiba('gravatai')] },
  montenegro: { chain: [guaiba('montenegro')] },
  taquari: { chain: [ana('86950000'), guaiba('taquari')] },
  taquara: { chain: [guaiba('taquara')] },
  // Só niveldosrios (Cais Mauá; a leitura do nivelguaiba é do Gasômetro, com outro zero)
  portoalegre: { chain: [rios('portoalegre')] }
};

export function getStationRule(slug: string): StationRule | undefined {
  return STATION_RULES[slug];
}

// ----------------------------------------------------------------------------------------------------------------
// Validação e escolha (funções puras, usadas pelo coletor e pelos testes)
// ----------------------------------------------------------------------------------------------------------------

export interface SourceReading {
  source: SourceId;
  ref: string;
  /** Nível em metros */
  level: number;
  /** Horário REAL da medição, em ms (UTC). Nunca o horário da consulta. */
  tsMs: number;
  rate?: number;
  trend?: 'subindo' | 'descendo' | 'estavel';
  sourceUrl?: string;
  apiEndpoint?: string;
  /** Leitura válida IMEDIATAMENTE anterior da mesma série (mesma fonte e estação, horário distinto). Só a ANA preenche; serve à confirmação de zero. */
  confirmation?: { source: SourceId; ref: string; level: number; tsMs: number };
}

export interface LastKnown {
  level: number;
  tsMs: number;
}

export interface ResolveOptions {
  nowMs: number;
  /** Leitura mais nova que isto é "atual"; mais velha leva à próxima fonte (e, se nenhuma for atual, vale a mais nova) */
  freshMs: number;
  /** Leitura mais velha que isto não é aceita de forma alguma */
  maxAgeMs: number;
  /** Tolerância para relógio adiantado da fonte */
  futureSkewMs: number;
  /** Uma fonte alternativa não pode destoar mais que isto da última leitura válida recente (m) */
  maxFallbackDivergenceM: number;
  /** "Recente" para a regra acima */
  coherenceWindowMs: number;
  minLevel: number;
  maxLevel: number;
  /** Intervalo máximo entre as duas leituras zero consecutivas que confirmam um zero (ms) */
  zeroConfirmMaxGapMs: number;
}

export const DEFAULT_RESOLVE: Omit<ResolveOptions, 'nowMs'> = {
  freshMs: 45 * 60_000,
  maxAgeMs: 12 * 3_600_000,
  futureSkewMs: 5 * 60_000,
  maxFallbackDivergenceM: 0.3,
  coherenceWindowMs: 3 * 3_600_000,
  minLevel: -5,
  maxLevel: 40,
  zeroConfirmMaxGapMs: 60 * 60_000
};

export type RejectReason =
  | 'sem_dado'
  | 'nivel_invalido'
  | 'nivel_implausivel'
  | 'horario_ausente_ou_invalido'
  | 'horario_no_futuro'
  | 'horario_antigo_demais'
  | 'incoerente_com_ultima_leitura'
  | 'zero_nao_corroborado';

/** Valida uma leitura recebida. HTTP 200 não basta: valor, horário real e plausibilidade são conferidos. */
export function validateReading(r: SourceReading | null | undefined, o: ResolveOptions): { ok: true } | { ok: false; reason: RejectReason } {
  if (!r) return { ok: false, reason: 'sem_dado' };
  if (typeof r.level !== 'number' || !Number.isFinite(r.level)) return { ok: false, reason: 'nivel_invalido' };
  if (r.level < o.minLevel || r.level > o.maxLevel) return { ok: false, reason: 'nivel_implausivel' };
  if (typeof r.tsMs !== 'number' || !Number.isFinite(r.tsMs) || r.tsMs <= 0) return { ok: false, reason: 'horario_ausente_ou_invalido' };
  if (r.tsMs > o.nowMs + o.futureSkewMs) return { ok: false, reason: 'horario_no_futuro' };
  if (o.nowMs - r.tsMs > o.maxAgeMs) return { ok: false, reason: 'horario_antigo_demais' };
  return { ok: true };
}

/**
 * Zero só vale com DUAS leituras consecutivas da ANA, da mesma estação física (a confirmação vem da MESMA resposta da ANA: a série
 * do dia que a própria consulta já traz), com horários reais distintos (a anterior é estritamente mais antiga), a anterior também
 * exatamente zero, até `zeroConfirmMaxGapMs` antes da atual (sem leitura vazia/ausente no meio) e recente. Não depende de memória
 * do servidor nem do banco: um reinício entre dois ciclos não muda o resultado. Outras fontes nunca confirmam um zero.
 */
export function isZeroConfirmed(r: SourceReading, o: ResolveOptions): boolean {
  const c = r.confirmation;
  if (r.source !== 'ana' || !c || c.source !== 'ana' || c.ref !== r.ref) return false;
  if (!Number.isFinite(c.tsMs) || c.tsMs <= 0 || c.level !== 0) return false;
  if (c.tsMs >= r.tsMs) return false;
  if (r.tsMs - c.tsMs > o.zeroConfirmMaxGapMs) return false;
  return o.nowMs - c.tsMs <= o.coherenceWindowMs;
}

export interface Attempt {
  source: SourceId;
  ref: string;
  outcome: 'escolhida' | 'antiga_guardada' | 'falha_da_fonte' | RejectReason;
  /** Tipo da falha quando a fonte não respondeu (timeout, rate_limited, circuit_open, http, network, invalid) */
  failKind?: string;
  ageMin?: number;
}

export interface Resolution {
  chosen: SourceReading | null;
  /** A leitura escolhida é antiga (nenhuma fonte tinha leitura atual) */
  stale: boolean;
  /** Foi usada uma fonte que não é a primeira da cadeia */
  contingency: boolean;
  attempts: Attempt[];
}

export type ReadingFetcher = (b: Binding) => Promise<SourceReading | null>;

/**
 * Percorre a cadeia da estação em ordem, de forma sequencial (só consulta a próxima fonte se a anterior falhou, não deu leitura
 * válida ou deu leitura antiga). A primeira leitura válida e ATUAL vence. Se nenhuma for atual, vale a mais nova entre as válidas
 * (uma leitura real e antiga, que a tela mostra como desatualizada). Sem nenhuma leitura válida, devolve `chosen: null`.
 */
export async function resolveStation(rule: StationRule, fetchReading: ReadingFetcher, o: ResolveOptions, last?: LastKnown | null): Promise<Resolution> {
  const attempts: Attempt[] = [];
  let best: { reading: SourceReading; idx: number } | null = null;
  for (let idx = 0; idx < rule.chain.length; idx++) {
    const b = rule.chain[idx];
    let reading: SourceReading | null = null;
    try {
      reading = await fetchReading(b);
    } catch (err: any) {
      attempts.push({ source: b.source, ref: b.ref, outcome: 'falha_da_fonte', failKind: err?.kind || 'invalid' });
      continue;
    }
    const v = validateReading(reading, o);
    if (!v.ok) {
      attempts.push({ source: b.source, ref: b.ref, outcome: (v as any).reason as RejectReason });
      continue;
    }
    const r = reading as SourceReading;
    // Zero exato: só com confirmação por DUAS leituras da ANA seguidas (ver o critério no cabeçalho deste arquivo)
    if (r.level === 0 && !isZeroConfirmed(r, o)) {
      attempts.push({ source: b.source, ref: b.ref, outcome: 'zero_nao_corroborado' });
      continue;
    }
    // Fonte alternativa: não pode destoar da última leitura válida recente (proteção contra régua errada)
    if (idx > 0 && last && o.nowMs - last.tsMs <= o.coherenceWindowMs && Math.abs(r.level - last.level) > o.maxFallbackDivergenceM) {
      attempts.push({ source: b.source, ref: b.ref, outcome: 'incoerente_com_ultima_leitura', ageMin: Math.round((o.nowMs - r.tsMs) / 60000) });
      continue;
    }
    const age = o.nowMs - r.tsMs;
    if (age <= o.freshMs) {
      attempts.push({ source: b.source, ref: b.ref, outcome: 'escolhida', ageMin: Math.round(age / 60000) });
      return { chosen: r, stale: false, contingency: idx > 0, attempts };
    }
    attempts.push({ source: b.source, ref: b.ref, outcome: 'antiga_guardada', ageMin: Math.round(age / 60000) });
    if (!best || r.tsMs > best.reading.tsMs) best = { reading: r, idx };
  }
  if (best) {
    const a = attempts.find((x) => x.source === best!.reading.source && x.ref === best!.reading.ref && x.outcome === 'antiga_guardada');
    if (a) a.outcome = 'escolhida';
    return { chosen: best.reading, stale: true, contingency: best.idx > 0, attempts };
  }
  return { chosen: null, stale: false, contingency: false, attempts };
}
