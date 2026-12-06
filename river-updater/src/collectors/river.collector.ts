import { LoggerService } from '../logs/logger.service.js';
import { DEFESA_CIVIL_TAGS_DATA_QUERY } from './defesa-civil-query.js';
import { SupabaseService, DBCity, DBStation } from '../services/supabase.service.js';
import { ValidationService, RawStationPayload } from '../services/validation.service.js';
import { AuditService } from '../services/audit.service.js';
import { HealthService } from '../services/health.service.js';
import { anaGate, guaibaGate, riosGate, ANA_BASE_URL } from '../services/source-gates.js';
import { SourceError } from '../services/source-gate.js';
import {
  Binding,
  SourceReading,
  SOURCE_ORIGIN,
  STATION_RULES,
  DEFAULT_RESOLVE,
  resolveStation,
  Resolution,
  ResolveOptions
} from '../services/station-sources.js';

export type { DBCity, DBStation };

export const CITY_THRESHOLDS: Record<string, { normal: number; attention: number; alert: number; flood: number }> = {
  'Santa Tereza': { normal: 4.0, attention: 6.0, alert: 9.0, flood: 15.0 },
  'Muçum': { normal: 4.0, attention: 5.0, alert: 9.0, flood: 18.0 },
  'Encantado': { normal: 4.0, attention: 5.0, alert: 9.0, flood: 12.0 },
  'Roca Sales': { normal: 12.0, attention: 14.0, alert: 16.0, flood: 18.0 },
  'Lajeado': { normal: 13.0, attention: 15.0, alert: 17.0, flood: 19.0 },
  'Estrela': { normal: 13.0, attention: 15.0, alert: 17.0, flood: 19.0 },
  'Linha José Júlio': { normal: 4.0, attention: 6.5, alert: 10.0, flood: 24.5 },
  'Passo Carreiro': { normal: 3.0, attention: 4.5, alert: 5.5, flood: 6.5 },
  'Linha Colombo': { normal: 3.0, attention: 4.5, alert: 5.5, flood: 6.5 },
  'Passo Tainhas': { normal: 2.5, attention: 4.0, alert: 5.5, flood: 10.5 },
  'Barra do Fão': { normal: 3.5, attention: 5.0, alert: 7.0, flood: 10.0 },
  'Porto Mariante': { normal: 6.0, attention: 7.0, alert: 11.0, flood: 14.0 },
  'Cruzeiro do Sul': { normal: 13.0, attention: 15.0, alert: 17.0, flood: 19.0 },
  'Bom Retiro do Sul': { normal: 8.0, attention: 12.0, alert: 12.0, flood: 16.5 }, // SGB: alerta 12,00 m e inundação 16,50 m; o SGB não define atenção separada (= alerta)
  'Porto Alegre': { normal: 1.5, attention: 2.0, alert: 2.5, flood: 3.0 },
  'São Leopoldo': { normal: 2.5, attention: 3.5, alert: 3.8, flood: 4.5 },
  'Gravataí': { normal: 2.5, attention: 3.25, alert: 4.0, flood: 4.75 },
  'Montenegro': { normal: 2.0, attention: 3.0, alert: 4.0, flood: 6.0 },
  'São Sebastião do Caí': { normal: 4.0, attention: 5.0, alert: 7.0, flood: 10.5 },
  'Taquari': { normal: 3.0, attention: 4.0, alert: 6.5, flood: 8.5 },
  'Taquara': { normal: 3.0, attention: 4.0, alert: 5.0, flood: 6.0 },
  'Cachoeira do Sul': { normal: 6.0, attention: 7.5, alert: 8.0, flood: 9.0 },
  'Dona Francisca': { normal: 4.0, attention: 5.5, alert: 6.5, flood: 7.5 },
  'Feliz': { normal: 4.5, attention: 6.0, alert: 7.5, flood: 9.0 },
  'Rio Pardo': { normal: 7.0, attention: 10.0, alert: 11.5, flood: 12.5 },
};

// Réguas sem cotas oficiais conhecidas: só informam o nível; nunca recebem as cotas padrão nem a situação de alerta.
export const NO_COTAS_SLUGS = new Set<string>(['forqueta', 'linhagonzaga', 'novapalmira', 'valereal', 'saovendelino', 'arroiocaraa', 'altorolante']);

export function getCityThresholds(cityName: string) {
  return CITY_THRESHOLDS[cityName] || { normal: 3.0, attention: 5.0, alert: 7.0, flood: 9.0 };
}

export const OFFICIAL_CATALOG_CITIES: Omit<DBCity, 'id'>[] = [
  // VALE DO TAQUARI
  { name: 'Santa Tereza', slug: 'santatereza', river: 'Rio Taquari', basin: 'taquari', latitude: -29.1781, longitude: -51.7322, active: true, ordem: 0 },
  { name: 'Linha José Júlio', slug: 'linhajosejulio', river: 'Rio das Antas', basin: 'taquari', latitude: -29.0978, longitude: -51.6997, active: true, ordem: 1 },
  { name: 'Passo Carreiro', slug: 'passocarreiro', river: 'Rio Carreiro', basin: 'taquari', latitude: -28.8489, longitude: -51.8325, active: true, ordem: 2 },
  { name: 'Linha Colombo', slug: 'linhacolombo', river: 'Rio Guaporé', basin: 'taquari', latitude: -28.9122, longitude: -51.9531, active: true, ordem: 3 },
  { name: 'Passo Tainhas', slug: 'passotainhas', river: 'Rio Tainhas', basin: 'taquari', latitude: -28.8681, longitude: -50.4561, active: true, ordem: 4 },
  { name: 'Barra do Fão', slug: 'barradofao', river: 'Rio Forqueta', basin: 'taquari', latitude: -29.2239, longitude: -52.1622, active: true, ordem: 5 },
  // Régua ANA 86878700 (operada pela Defesa Civil RS), no Rio Forqueta, perto da foz; sem cotas conhecidas (só nível)
  { name: 'Forqueta', slug: 'forqueta', river: 'Rio Forqueta', basin: 'taquari', latitude: -29.4214, longitude: -51.9661, active: true, ordem: 14 },
  { name: 'Porto Mariante', slug: 'portomariante', river: 'Rio Taquari', basin: 'taquari', latitude: -29.6922, longitude: -51.97, active: true, ordem: 13 },
  { name: 'Muçum', slug: 'mucum', river: 'Rio Taquari', basin: 'taquari', latitude: -29.1672, longitude: -51.8686, active: true, ordem: 1 },
  { name: 'Encantado', slug: 'encantado', river: 'Rio Taquari', basin: 'taquari', latitude: -29.2344, longitude: -51.855, active: true, ordem: 2 },
  { name: 'Roca Sales', slug: 'rocasales', river: 'Rio Taquari', basin: 'taquari', latitude: -29.2811, longitude: -51.8672, active: true, ordem: 3 },
  { name: 'Lajeado', slug: 'lajeado', river: 'Rio Taquari', basin: 'taquari', latitude: -29.4678, longitude: -51.9614, active: true, ordem: 4 },
  { name: 'Estrela', slug: 'estrela', river: 'Rio Taquari', basin: 'taquari', latitude: -29.5011, longitude: -51.9614, active: true, ordem: 5 },
  { name: 'Cruzeiro do Sul', slug: 'cruzeirodosul', river: 'Rio Taquari', basin: 'taquari', latitude: -29.5147, longitude: -51.9861, active: true, ordem: 11 },
  { name: 'Bom Retiro do Sul', slug: 'bomretirodosul', river: 'Rio Taquari', basin: 'taquari', latitude: -29.6019, longitude: -51.9482, active: true, ordem: 6 },
  // BACIA DO GUAÍBA
  { name: 'Porto Alegre', slug: 'portoalegre', river: 'Rio Guaíba', basin: 'guaiba', latitude: -30.0346, longitude: -51.2177, active: true, ordem: 7 },
  { name: 'São Leopoldo', slug: 'saoleopoldo', river: 'Rio dos Sinos', basin: 'guaiba', latitude: -29.7603, longitude: -51.1472, active: true, ordem: 8 },
  { name: 'Gravataí', slug: 'gravatai', river: 'Rio Gravataí', basin: 'guaiba', latitude: -29.9444, longitude: -50.9919, active: true, ordem: 9 },
  { name: 'Montenegro', slug: 'montenegro', river: 'Rio Caí', basin: 'guaiba', latitude: -29.6889, longitude: -51.4611, active: true, ordem: 10 },
  { name: 'São Sebastião do Caí', slug: 'saosebastiaodocai', river: 'Rio Caí', basin: 'guaiba', latitude: -29.5872, longitude: -51.3767, active: true, ordem: 11 },
  { name: 'Taquari', slug: 'taquari', river: 'Rio Taquari', basin: 'guaiba', latitude: -29.8069, longitude: -51.8758, active: true, ordem: 12 },
  { name: 'Taquara', slug: 'taquara', river: 'Rio dos Sinos', basin: 'guaiba', latitude: -29.6506, longitude: -50.7803, active: true, ordem: 13 },
  { name: 'Cachoeira do Sul', slug: 'cachoeiradosul', river: 'Rio Jacuí', basin: 'guaiba', latitude: -30.0078, longitude: -53.0156, active: true, ordem: 14 },
  { name: 'Dona Francisca', slug: 'donafrancisca', river: 'Rio Jacuí', basin: 'guaiba', latitude: -29.6169, longitude: -53.3628, active: true, ordem: 15 },
  { name: 'Feliz', slug: 'feliz', river: 'Rio Caí', basin: 'guaiba', latitude: -29.4517, longitude: -51.3050, active: true, ordem: 16 },
  // Réguas de altura (nível do rio, não altitude) verificadas em 07/11/2026 na ANA; sem cotas conhecidas: só nível
  { name: 'Linha Gonzaga', slug: 'linhagonzaga', river: 'Rio Caí', basin: 'guaiba', latitude: -29.3075, longitude: -50.9958, active: true, ordem: 30 },
  { name: 'Nova Palmira', slug: 'novapalmira', river: 'Rio Caí', basin: 'guaiba', latitude: -29.3356, longitude: -51.1889, active: true, ordem: 31 },
  { name: 'Vale Real', slug: 'valereal', river: 'Rio Caí', basin: 'guaiba', latitude: -29.3997, longitude: -51.2536, active: true, ordem: 32 },
  { name: 'São Vendelino', slug: 'saovendelino', river: 'Arroio Forromeco', basin: 'guaiba', latitude: -29.3828, longitude: -51.3689, active: true, ordem: 33 },
  { name: 'Arroio Caraá', slug: 'arroiocaraa', river: 'Arroio Caraá', basin: 'guaiba', latitude: -29.7908, longitude: -50.4217, active: true, ordem: 34 },
  { name: 'Alto Rolante', slug: 'altorolante', river: 'Rio Rolante', basin: 'guaiba', latitude: -29.645, longitude: -50.5106, active: true, ordem: 35 },
  { name: 'Rio Pardo', slug: 'riopardo', river: 'Rio Jacuí', basin: 'guaiba', latitude: -29.9897, longitude: -52.3783, active: true, ordem: 17 }
];

OFFICIAL_CATALOG_CITIES.forEach((c) => {
  const th = NO_COTAS_SLUGS.has(c.slug) ? { normal: 0, attention: 0, alert: 0, flood: 0 } : getCityThresholds(c.name);
  c.normal_level = th.normal;
  c.attention_level = th.attention;
  c.alert_level = th.alert;
  c.flood_level = th.flood;
});

export function isValidUuid(id: string | null | undefined): boolean {
  if (!id || typeof id !== 'string') return false;
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return uuidRegex.test(id.trim());
}

export function normalizeKey(str: string): string {
  if (!str) return '';
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

export const CITY_ALIASES: Record<string, string> = {
  'santatereza': 'santatereza',
  'santaterezamontante': 'santatereza',
  'riosantatereza': 'santatereza',
  'estacaosantatereza': 'santatereza',
  'mucum': 'mucum',
  'mucumcentro': 'mucum',
  'estacaomucum': 'mucum',
  'encantado': 'encantado',
  'encantadoponte': 'encantado',
  'estacaoencantado': 'encantado',
  'rocasales': 'rocasales',
  'estacaorocasales': 'rocasales',
  'lajeado': 'lajeado',
  'lajeadoporto': 'lajeado',
  'portodelajeado': 'lajeado',
  'lajeadocentros': 'lajeado',
  'estacaolajeado': 'lajeado',
  'estrela': 'estrela',
  'estrelataquari': 'estrela',
  'cruzeirodosul': 'cruzeirodosul',
  'bomretirodosul': 'bomretirodosul',
  'bomretiro': 'bomretirodosul',
  'barragembomretiro': 'bomretirodosul',
  'portoalegre': 'portoalegre',
  'guaiba': 'portoalegre',
  'saoleopoldo': 'saoleopoldo',
  'taquara': 'taquara',
  'feliz': 'feliz',
  'saosebastiaodocai': 'saosebastiaodocai',
  'gravatai': 'gravatai',
  'cachoeiradosul': 'cachoeiradosul',
  'donafrancisca': 'donafrancisca',
  'riopardo': 'riopardo'
};

export function findOfficialCityMatch(rawInput: string, catalogCities: DBCity[]) {
  const norm = normalizeKey(rawInput);
  if (norm) {
    for (const city of catalogCities) {
      if (city.id && normalizeKey(city.id) === norm) return { city, matchedBy: 'exact_id', rawInput };
      if (normalizeKey(city.slug) === norm) return { city, matchedBy: 'exact_slug', rawInput };
      if (normalizeKey(city.name) === norm) return { city, matchedBy: 'exact_name', rawInput };
    }
    const canonicalSlug = CITY_ALIASES[norm];
    if (canonicalSlug) {
      const found = catalogCities.find((c) => c.slug === canonicalSlug);
      if (found) return { city: found, matchedBy: 'alias', rawInput };
    }
  }
  if (norm) {
    for (const city of catalogCities) {
      const cNorm = normalizeKey(city.name);
      const sNorm = normalizeKey(city.slug);
      if (norm.includes(sNorm) || norm.includes(cNorm) || sNorm.includes(norm)) {
        return { city, matchedBy: 'partial', rawInput };
      }
    }
  }
  return null;
}

export async function fetchWithRetry(
  url: string,
  options: RequestInit = {},
  maxRetries: number = 3,
  initialDelayMs: number = 800,
  timeoutMs: number = 10000
): Promise<Response> {
  let attempt = 0;
  let delay = initialDelayMs;

  while (attempt < maxRetries) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      attempt++;
      const response = await fetch(url, {
        ...options,
        signal: controller.signal
      });
      clearTimeout(timeoutId);
      if (response.ok) return response;
      if (response.status >= 500 || response.status === 429) {
        // Retry
      } else {
        throw new Error(`HTTP ${response.status}`);
      }
    } catch (err: any) {
      clearTimeout(timeoutId);
      if (err.name === 'AbortError') {
        LoggerService.warn('RiverCollector', `Timeout de ${timeoutMs}ms atingido para ${url}`);
      }
      if (attempt >= maxRetries) throw err;
    }
    await new Promise((res) => setTimeout(res, delay));
    delay *= 2;
  }
  throw new Error(`Max retries ou timeout excedido para ${url}`);
}

// As chaves de data das fontes ("2026-09-21 20:45") estão em horário de Brasília (UTC-3).
// Sem o offset, o runtime (UTC) gravaria a leitura 3 horas antes do horário real.
function withBrasiliaOffset(iso: string): string {
  return /:\d{2}/.test(iso) && !/(Z|[+-]\d{2}:?\d{2})$/.test(iso) ? iso + '-03:00' : iso;
}

function parseKeyToTimeMs(key: string): number {
  if (!key) return 0;
  if (key.includes('/')) {
    const parts = key.trim().split(' ');
    const dateParts = parts[0].split('/');
    if (dateParts.length === 3) {
      const day = dateParts[0].padStart(2, '0');
      const month = dateParts[1].padStart(2, '0');
      const year = dateParts[2].length === 2 ? `20${dateParts[2]}` : dateParts[2];
      const timePart = parts[1] || '00:00:00';
      const isoStr = `${year}-${month}-${day}T${timePart}`;
      const t = new Date(withBrasiliaOffset(isoStr)).getTime();
      if (!isNaN(t)) return t;
    }
  }
  const t = new Date(withBrasiliaOffset(key.replace(' ', 'T'))).getTime();
  return isNaN(t) ? 0 : t;
}

// Estações sem página nas fontes agregadoras: leitura direta da telemetria pública da ANA (mesma base do SGB/SACE)
const ANA_STATION_CODES: Record<string, string> = {
  barradofao: '86780000',
  forqueta: '86878700',
  linhagonzaga: '87150000',
  novapalmira: '87160000',
  valereal: '87163000',
  saovendelino: '87168000',
  arroiocaraa: '87318000',
  altorolante: '87350000',
  passotainhas: '86160000',
  passocarreiro: '86500000',
  linhacolombo: '86560000',
  linhajosejulio: '86472000',
  portomariante: '86895000',
  // Encantado (Rio Taquari, SGB/ANA): fonte original. A niveldosrios repassa esta mesma estação em cm rotulados como m.
  encantado: '86720000',
  // Passo São Lourenço (Rio Jacuí, SGB/ANA): mesma régua das cotas de Cachoeira do Sul (normal 7,50 / inundação 9,00 m).
  // Substitui a leitura da nivelguaiba, que gravou um valor impossível (21,69 m) em 29/09.
  cachoeiradosul: '85642000'
};

// Estações da ANA usadas só para CHUVA medida: as de nível acima + Santa Tereza (86472600, Rio Taquari).
// Santa Tereza fica de fora de ANA_STATION_CODES de propósito, para não trocar a fonte do nível dela.
const ANA_RAIN_STATION_CODES: Record<string, string> = {
  ...ANA_STATION_CODES,
  santatereza: '86472600',
  // Estação Estrela (86879300): mede chuva além do nível e é a mesma régua de Lajeado, Estrela e Cruzeiro do Sul (ver station-sources.ts)
  lajeado: '86879300',
  estrela: '86879300',
  cruzeirodosul: '86879300'
};

// Estações de CABECEIRA da bacia do Taquari (onde a chuva de uma cheia cai primeiro, antes do rio
// subir lá embaixo). Usadas para reconstituir a chuva real de um evento já ocorrido.
export const TAQUARI_HEADWATER_CODES: string[] = [
  ANA_RAIN_STATION_CODES.santatereza,
  ANA_RAIN_STATION_CODES.linhajosejulio,
  ANA_RAIN_STATION_CODES.passocarreiro,
  ANA_RAIN_STATION_CODES.linhacolombo,
  ANA_RAIN_STATION_CODES.passotainhas
];

export interface AnaRain {
  rain1h: number;
  rain6h: number;
  rain24h: number;
  rain72h: number;
  rain7d: number | null;
  lastMs: number;
}

// Cobertura mínima de leituras (a ANA mede a cada 15 min) para confiar num acumulado
const ANA_MIN_COVERAGE = 0.6;
// Sem leitura recente, o pluviômetro é ignorado e vale a estimativa do modelo
const ANA_MAX_AGE_MS = 3 * 60 * 60 * 1000;

// Busca o XML da ANA para a chuva, devolvendo o motivo real da falha (HTTP, timeout ou rede) em vez de
// uma mensagem genérica. Função própria da chuva: não altera o fetchWithRetry usado pelos níveis.
async function fetchAnaRainText(url: string): Promise<string> {
  // Passa pelo portão compartilhado da ANA (limite de consultas simultâneas, fila, backoff para 429/timeout e disjuntor).
  // O motivo real da falha continua sendo devolvido (HTTP 429, tempo esgotado, rede, fonte em espera de recuperação).
  try {
    return await anaGate.fetchText(url, { headers: { Accept: 'application/xml' } }, { priority: 2 });
  } catch (err: any) {
    throw new Error(String(err?.message || 'sem resposta'));
  }
}

/**
 * Chuva MEDIDA (pluviômetro) das estações telemétricas da ANA, por slug de cidade.
 * O campo <Chuva> é o incremento de cada leitura de 15 min, então o acumulado é a soma.
 * Estação sem dado recente ou com muitas falhas fica de fora (o chamador usa o modelo).
 */
export async function fetchAnaRain(catalogCities: DBCity[] = [], failures?: Map<string, string>): Promise<Map<string, AnaRain>> {
  const brDate = (d: Date) => d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  const nowMs = Date.now();
  const dataFim = brDate(new Date(nowMs));
  const dataInicio = brDate(new Date(nowMs - 8 * 24 * 60 * 60 * 1000));
  const out = new Map<string, AnaRain>();

  await Promise.all(
    catalogCities
      .filter((city) => ANA_RAIN_STATION_CODES[city.slug] && !DEFESA_CIVIL_CIDADES_CODES[city.slug])
      .map(async (city) => {
        const apiUrl = `${ANA_BASE_URL}/ServiceANA.asmx/DadosHidrometeorologicos?CodEstacao=${ANA_RAIN_STATION_CODES[city.slug]}&DataInicio=${encodeURIComponent(dataInicio)}&DataFim=${encodeURIComponent(dataFim)}`;
        try {
          const xml = await fetchAnaRainText(apiUrl);

          const samples: { ms: number; mm: number }[] = [];
          for (const block of xml.matchAll(/<DadosHidrometereologicos[^>]*>([\s\S]*?)<\/DadosHidrometereologicos>/g)) {
            const dt = /<DataHora>\s*([^<]*?)\s*<\/DataHora>/.exec(block[1])?.[1];
            const chuva = /<Chuva>\s*([^<]*?)\s*<\/Chuva>/.exec(block[1])?.[1];
            if (!dt || !chuva) continue;
            const mm = Number(chuva);
            const ms = new Date(dt.replace(' ', 'T') + '-03:00').getTime();
            if (isNaN(mm) || isNaN(ms) || mm < 0 || ms > nowMs) continue;
            samples.push({ ms, mm });
          }
          if (samples.length === 0) {
            failures?.set(city.slug, 'ANA sem leituras de chuva no período');
            return;
          }

          const lastMs = Math.max(...samples.map((s) => s.ms));
          if (nowMs - lastMs > ANA_MAX_AGE_MS) {
            failures?.set(city.slug, `última leitura da ANA com mais de ${ANA_MAX_AGE_MS / 3600000}h`);
            return;
          }

          const windowSum = (hours: number) => {
            const from = nowMs - hours * 60 * 60 * 1000;
            const inWindow = samples.filter((s) => s.ms > from);
            const coverage = inWindow.length / (hours * 4);
            return { total: Number(inWindow.reduce((a, s) => a + s.mm, 0).toFixed(2)), coverage };
          };
          const w72 = windowSum(72);
          if (w72.coverage < ANA_MIN_COVERAGE) {
            failures?.set(city.slug, `cobertura insuficiente (${Math.round(w72.coverage * 100)}% das leituras em 72h)`);
            return;
          }
          const w7d = windowSum(168);

          out.set(city.slug, {
            rain1h: windowSum(1).total,
            rain6h: windowSum(6).total,
            rain24h: windowSum(24).total,
            rain72h: w72.total,
            rain7d: w7d.coverage >= ANA_MIN_COVERAGE ? w7d.total : null,
            lastMs
          });
        } catch (err: any) {
          // sem dado da ANA: essa estação segue sem chuva medida (o motivo é devolvido ao chamador)
          failures?.set(city.slug, err?.message || String(err));
        }
      })
  );
  return out;
}

// Estações da Rede Hidrometeorológica da Defesa Civil RS usadas para CHUVA medida nas cabeceiras
// do Taquari-Antas que a ANA não cobre (sem estação de nível ali, só pluviômetro da Defesa Civil).
// Códigos descobertos manualmente varrendo a API pública (ver sessão de pesquisa); a API não tem
// endpoint de listagem, só consulta por código já conhecido.
const DEFESA_CIVIL_STATION_CODES: Record<string, string> = {
  bomjesus: 'DCRS-00086',
  saofranciscopaula: 'DCRS-00084',
  muitoscapoes: 'DCRS-00110',
  protasioalves: 'DCRS-00007',
  antonioprado: 'DCRS-00087',
  guapore: 'DCRS-00121',
  cotipora: 'DCRS-00057',
  marau: 'DCRS-00017'
};

// Cidades do site cujo pluviômetro é da Defesa Civil RS (estação indicada pelo João, 06/12/2026). Ficam FORA de HEADWATER_SLUGS de propósito:
// não são cabeceiras, só ganham chuva medida em vez da estimativa do Open-Meteo. Estas cidades usam a Defesa Civil e não consultam a ANA
// (Encantado e Cachoeira do Sul tinham código ANA; agora valem as estações 00082 e 00113).
const DEFESA_CIVIL_CIDADES_CODES: Record<string, string> = {
  arroiodomeio: 'DCRS-00123',
  cachoeiradosul: 'DCRS-00113',
  // Estações da bacia Taquari-Antas (rótulo da própria Defesa Civil) que ainda não eram cidades do site: cadastradas só com chuva
  canudosdovale: 'DCRS-00068',
  imigrante: 'DCRS-00009',
  novaroma: 'DCRS-00008',
  putinga: 'DCRS-00013',
  teutonia: 'DCRS-00010',
  travesseiro: 'DCRS-00011',
  uniaodaserra: 'DCRS-00018',
  caraa: 'DCRS-00025',
  donafrancisca: 'DCRS-00102',
  encantado: 'DCRS-00082',
  gravatai: 'DCRS-00120',
  montenegro: 'DCRS-00012',
  mucum: 'DCRS-00091',
  portoalegre: 'DCRS-00122',
  riopardo: 'DCRS-00101',
  rocasales: 'DCRS-00092',
  rolante: 'DCRS-00006',
  saoleopoldo: 'DCRS-00070'
};

// Todas as 12 cabeceiras do Taquari-Antas (5 já existentes do SGB/SACE + 7 novas da Defesa Civil
// RS). `cities.basin_section` não existe de fato no banco (é só um campo do frontend, mesclado com
// initialData.ts por slug) — por isso a lista fica hardcoded aqui, igual aos mapas de código acima.
export const HEADWATER_SLUGS = [
  'santatereza', 'linhajosejulio', 'passocarreiro', 'linhacolombo', 'passotainhas',
  'vacaria', 'ibiraiaras', 'auler',
  ...Object.keys(DEFESA_CIVIL_STATION_CODES)
];

const DEFESA_CIVIL_GRAPHQL_URL = 'https://redehidrometeorologica.defesacivil.rs.gov.br/graphql';
const DEFESA_CIVIL_MAX_AGE_MS = 3 * 60 * 60 * 1000;

/**
 * Chuva MEDIDA pela Defesa Civil RS. Só os acumulados que a API oferece hoje: 1 h, 6 h, 24 h e 7 dias (h168). Ausência de valor é `null`,
 * NUNCA zero. A chuva de 72 h NÃO existe na API atual (o campo h072 foi removido; h048 é de 48 h e não substitui): fica indisponível (`null`)
 * até haver uma forma comprovada de calculá-la. Não se aproxima 72 h por h048 nem por soma do "Historic".
 */
export interface DefesaCivilRain {
  rain1h: number | null;
  rain6h: number | null;
  rain24h: number;
  rain72h: null;
  rain7d: number | null;
  lastMs: number;
}

/**
 * O timestamp da Defesa Civil ("2026-11-06T19:05:00.000") NÃO traz fuso, mas é horário de Brasília (UTC-3, sem horário de verão desde 2019).
 * Sem fuso, `new Date(texto)` usa o fuso do servidor (UTC na Railway) e erraria 3 h. Aqui o fuso de Brasília é aplicado de forma explícita,
 * independentemente do fuso do servidor; se o texto JÁ traz fuso (Z ou ±hh:mm), é respeitado, sem deslocamento duplo.
 */
export function parseBrasiliaLocalTimestamp(text: unknown): number {
  if (typeof text !== 'string') return NaN;
  const s = text.trim();
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/.test(s)) return NaN;
  const hasZone = /(Z|[+-]\d{2}:?\d{2})$/.test(s);
  return new Date(hasZone ? s : `${s.replace(' ', 'T')}-03:00`).getTime();
}

/**
 * Interpreta a resposta da consulta Tags_data: filtra SÓ as estações pedidas (a API devolve ~130), rejeita leitura antiga/futura/sem horário válido
 * e mapeia os acumulados disponíveis. Função pura (usada pelo coletor e pelos testes).
 */
export function parseDefesaCivilTagsData(
  json: any,
  wanted: Array<[string, string]>,
  nowMs: number,
  failures?: Map<string, string>
): Map<string, DefesaCivilRain> {
  const out = new Map<string, DefesaCivilRain>();
  const stations: any[] = json?.data?.tags_data?.qualle_meteorologia || [];
  const byCode = new Map(stations.map((st) => [st?.codigo, st] as const));
  const num = (v: any) => (typeof v?.value === 'number' && Number.isFinite(v.value) && v.value >= 0 ? v.value : null);
  for (const [slug, code] of wanted) {
    const station = byCode.get(code);
    if (!station) {
      failures?.set(slug, `Defesa Civil RS sem estação para ${code}`);
      continue;
    }
    const lastMs = parseBrasiliaLocalTimestamp(station.timestamp);
    if (isNaN(lastMs) || lastMs > nowMs + 5 * 60_000) {
      failures?.set(slug, 'leitura da Defesa Civil RS sem horário válido');
      continue;
    }
    if (nowMs - lastMs > DEFESA_CIVIL_MAX_AGE_MS) {
      failures?.set(slug, `última leitura da Defesa Civil RS com mais de ${DEFESA_CIVIL_MAX_AGE_MS / 3600000}h`);
      continue;
    }
    const acumulado = station.data?.chuva?.acumulado || {};
    const rain24h = num(acumulado.h024);
    if (rain24h === null) {
      failures?.set(slug, 'Defesa Civil RS sem chuva acumulada de 24h');
      continue;
    }
    out.set(slug, { rain1h: num(acumulado.h001), rain6h: num(acumulado.h006), rain24h, rain72h: null, rain7d: num(acumulado.h168), lastMs });
  }
  return out;
}

/**
 * Chuva MEDIDA pela Rede Hidrometeorológica da Defesa Civil RS, por slug de cidade. Uma única requisição (consulta Tags_data do portal, que devolve
 * todas as estações); o filtro dos códigos que usamos é feito aqui no servidor. Falha, resposta vazia ou estação ausente => sem dado (nunca zero).
 */
export async function fetchDefesaCivilRain(catalogCities: DBCity[] = [], failures?: Map<string, string>): Promise<Map<string, DefesaCivilRain>> {
  const out = new Map<string, DefesaCivilRain>();
  const bySlug = new Map(catalogCities.map((c) => [c.slug, c] as const));
  const wanted = Object.entries({ ...DEFESA_CIVIL_STATION_CODES, ...DEFESA_CIVIL_CIDADES_CODES }).filter(([slug]) => bySlug.has(slug));
  if (wanted.length === 0) return out;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    let response: Response;
    try {
      response = await fetch(DEFESA_CIVIL_GRAPHQL_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/graphql-response+json,application/json;q=0.9' },
        body: JSON.stringify({ query: DEFESA_CIVIL_TAGS_DATA_QUERY }),
        signal: controller.signal
      });
    } finally {
      clearTimeout(timer);
    }
    const text = await response.text();
    if (!response.ok) throw new Error(`HTTP ${response.status} - ${text.slice(0, 200)}`);
    const json = JSON.parse(text);
    if (json.errors) throw new Error(`GraphQL: ${JSON.stringify(json.errors).slice(0, 200)}`);
    for (const [slug, rain] of parseDefesaCivilTagsData(json, wanted, Date.now(), failures)) out.set(slug, rain);
  } catch (err: any) {
    out.clear();
    for (const [slug] of wanted) failures?.set(slug, err?.message || String(err));
  }
  return out;
}

// Estação da Defesa Civil RS que mede a RADIAÇÃO SOLAR de cada cidade (para saber se o céu está nublado). Vale a estação indicada para a chuva; Lajeado e Forqueta usam
// a 00104 (Arroio do Meio/Lajeado). Cidade fora desta lista segue com a regra antiga de nublado (modelo).
const DEFESA_CIVIL_RADIACAO_CODES: Record<string, string> = {
  ...DEFESA_CIVIL_STATION_CODES,
  ...DEFESA_CIVIL_CIDADES_CODES,
  lajeado: 'DCRS-00104',
  forqueta: 'DCRS-00104'
};

export interface DefesaCivilSolar {
  wm2: number;
  atMs: number;
  station: string;
}

export interface DefesaCivilAmbiente {
  /** Radiação solar medida (W/m²) da estação da cidade, por slug */
  solar: Map<string, DefesaCivilSolar>;
  /** Slugs das cidades com chuva medida (1 h >= 0,1 mm) em alguma estação da rede a até CHUVA_PERTO_KM; cidades consultadas com sucesso e sem chuva ficam com false */
  chuvaPerto: Map<string, boolean>;
}

const CHUVA_PERTO_KM = 40;
const kmEntre = (la1: number, lo1: number, la2: number, lo2: number) => {
  const r = Math.PI / 180, dLa = (la2 - la1) * r, dLo = (lo2 - lo1) * r;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(dLo / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};

/**
 * Ambiente medido pela Defesa Civil RS numa única requisição: radiação solar da estação de cada cidade e "chuva por perto" (qualquer estação da rede, as ~130, a até 40 km).
 * Falha ou leitura velha => cidade fora dos mapas (nunca zero inventado); o site cai na regra antiga.
 */
export async function fetchDefesaCivilAmbiente(catalogCities: DBCity[] = []): Promise<DefesaCivilAmbiente> {
  const out: DefesaCivilAmbiente = { solar: new Map(), chuvaPerto: new Map() };
  if (catalogCities.length === 0) return out;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    let response: Response;
    try {
      response = await fetch(DEFESA_CIVIL_GRAPHQL_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/graphql-response+json,application/json;q=0.9' },
        body: JSON.stringify({ query: DEFESA_CIVIL_TAGS_DATA_QUERY }),
        signal: controller.signal
      });
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) return out;
    const json: any = JSON.parse(await response.text());
    if (json.errors) return out;
    const stations: any[] = json?.data?.tags_data?.qualle_meteorologia || [];
    if (stations.length === 0) return out;
    const byCode = new Map<string, any>(stations.map((st: any) => [st?.codigo, st] as const));
    const now = Date.now();
    // estações com chuva medida agora (leitura de até 30 min e acumulado de 1 h >= 0,1 mm)
    const molhadas = stations
      .map((st) => ({ la: Number(st?.position?.latitude), lo: Number(st?.position?.longitude), mm: st?.data?.chuva?.acumulado?.h001?.value, atMs: parseBrasiliaLocalTimestamp(st?.timestamp) }))
      .filter((s) => Number.isFinite(s.la) && Number.isFinite(s.lo) && typeof s.mm === 'number' && s.mm >= 0.1 && !isNaN(s.atMs) && now - s.atMs <= 30 * 60_000);
    for (const city of catalogCities) {
      if (typeof city.latitude === 'number' && typeof city.longitude === 'number') {
        out.chuvaPerto.set(city.slug, molhadas.some((s) => kmEntre(city.latitude, city.longitude, s.la, s.lo) <= CHUVA_PERTO_KM));
      }
      const code = DEFESA_CIVIL_RADIACAO_CODES[city.slug];
      if (!code) continue;
      const st = byCode.get(code);
      const v = st?.data?.radiacaosolar?.atual?.value;
      const atMs = parseBrasiliaLocalTimestamp(st?.timestamp);
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || isNaN(atMs) || now - atMs > 45 * 60_000) continue;
      out.solar.set(city.slug, { wm2: v, atMs, station: code });
    }
  } catch {
    out.solar.clear();
    out.chuvaPerto.clear();
  }
  return out;
}

export interface AnaRainWindow {
  totalMm: number;
  max24hMm: number;
  max24hStartMs: number;
  samples: number;
}

/**
 * Chuva MEDIDA (pluviômetro da ANA) de UMA estação num intervalo de datas já encerrado (ex.: o período
 * de uma cheia passada). Diferente de fetchAnaRain (que olha as últimas N horas a partir de agora),
 * esta função aceita qualquer [fromMs, toMs] e devolve o total do período e o maior acumulado em
 * qualquer janela de 24h dentro dele. Usada só para preencher o histórico de enchentes com dados
 * reais medidos — nunca estimados.
 */
export async function fetchAnaRainWindow(stationCode: string, fromMs: number, toMs: number, status?: { failed?: boolean }): Promise<AnaRainWindow | null> {
  const brDate = (ms: number) => new Date(ms).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  // Um dia de folga de cada lado: a API da ANA recorta por dia civil, não por hora exata
  const dataInicio = brDate(fromMs - 24 * 60 * 60 * 1000);
  const dataFim = brDate(toMs + 24 * 60 * 60 * 1000);
  const apiUrl = `${ANA_BASE_URL}/ServiceANA.asmx/DadosHidrometeorologicos?CodEstacao=${stationCode}&DataInicio=${encodeURIComponent(dataInicio)}&DataFim=${encodeURIComponent(dataFim)}`;

  try {
    const xml = await fetchAnaRainText(apiUrl);
    const samples: { ms: number; mm: number }[] = [];
    for (const block of xml.matchAll(/<DadosHidrometereologicos[^>]*>([\s\S]*?)<\/DadosHidrometereologicos>/g)) {
      const dt = /<DataHora>\s*([^<]*?)\s*<\/DataHora>/.exec(block[1])?.[1];
      const chuva = /<Chuva>\s*([^<]*?)\s*<\/Chuva>/.exec(block[1])?.[1];
      if (!dt || !chuva) continue;
      const mm = Number(chuva);
      const ms = new Date(dt.replace(' ', 'T') + '-03:00').getTime();
      if (isNaN(mm) || isNaN(ms) || mm < 0 || ms < fromMs || ms > toMs) continue;
      samples.push({ ms, mm });
    }
    if (samples.length === 0) return null;
    samples.sort((a, b) => a.ms - b.ms);

    const totalMm = samples.reduce((acc, s) => acc + s.mm, 0);

    // Maior chuva em qualquer janela de 24h dentro do período (soma com janela deslizante)
    let max24hMm = 0;
    let max24hStartMs = samples[0].ms;
    let left = 0;
    let windowSum = 0;
    for (let right = 0; right < samples.length; right++) {
      windowSum += samples[right].mm;
      while (samples[right].ms - samples[left].ms > 24 * 60 * 60 * 1000) {
        windowSum -= samples[left].mm;
        left++;
      }
      if (windowSum > max24hMm) {
        max24hMm = windowSum;
        max24hStartMs = samples[left].ms;
      }
    }

    return {
      totalMm: Number(totalMm.toFixed(1)),
      max24hMm: Number(max24hMm.toFixed(1)),
      max24hStartMs,
      samples: samples.length
    };
  } catch {
    if (status) status.failed = true;
    return null;
  }
}

export async function fetchFromANA(catalogCities: DBCity[] = []): Promise<RawStationPayload[]> {
  const brDate = (d: Date) => d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  const dataFim = brDate(new Date());
  const dataInicio = brDate(new Date(Date.now() - 24 * 60 * 60 * 1000));

  const fetchPromises = catalogCities
    .filter((city) => ANA_STATION_CODES[city.slug])
    .map(async (city) => {
      const code = ANA_STATION_CODES[city.slug];
      const apiUrl = `${ANA_BASE_URL}/ServiceANA.asmx/DadosHidrometeorologicos?CodEstacao=${code}&DataInicio=${encodeURIComponent(dataInicio)}&DataFim=${encodeURIComponent(dataFim)}`;
      try {
        const response = await fetchWithRetry(apiUrl, { headers: { 'Accept': 'application/xml' } }, 2, 800, 15000);
        const xml = await response.text();

        // Leituras: <DataHora>2026-09-21 19:45:00</DataHora> ... <Nivel>558.10</Nivel> (nível em cm)
        const readings: { ms: number; level: number }[] = [];
        for (const block of xml.matchAll(/<DadosHidrometereologicos[^>]*>([\s\S]*?)<\/DadosHidrometereologicos>/g)) {
          const dt = /<DataHora>\s*([^<]*?)\s*<\/DataHora>/.exec(block[1])?.[1];
          const nivel = /<Nivel>\s*([^<]*?)\s*<\/Nivel>/.exec(block[1])?.[1];
          if (!dt || !nivel) continue;
          const levelCm = Number(nivel);
          const ms = new Date(dt.replace(' ', 'T') + '-03:00').getTime();
          if (isNaN(levelCm) || isNaN(ms)) continue;
          readings.push({ ms, level: Number((levelCm / 100).toFixed(2)) });
        }
        if (readings.length === 0) return null;
        readings.sort((a, b) => a.ms - b.ms);

        const last = readings[readings.length - 1];
        // Descarta estação sem leitura recente (mais de 12 h) para não exibir dado velho como atual
        if (Date.now() - last.ms > 12 * 60 * 60 * 1000) return null;

        // Variação da última hora (m/h), pela leitura mais próxima de 60 min antes
        const target = last.ms - 60 * 60 * 1000;
        let prev = last;
        let minDiff = Infinity;
        for (const r of readings) {
          const diff = Math.abs(r.ms - target);
          if (diff < minDiff) { minDiff = diff; prev = r; }
        }
        const hours = (last.ms - prev.ms) / (1000 * 60 * 60);
        const rate = hours > 0 ? Number(((last.level - prev.level) / hours).toFixed(4)) : 0;
        const trend: 'subindo' | 'descendo' | 'estavel' = rate > 0.005 ? 'subindo' : rate < -0.005 ? 'descendo' : 'estavel';

        return {
          city: city.name,
          slug: city.slug,
          source_slug: city.slug,
          source_url: 'https://www.sgb.gov.br/sace/',
          api_endpoint: apiUrl,
          level: last.level,
          rate,
          trend,
          ts: new Date(last.ms).toISOString(),
          source_origin: 'telemetria.ana.gov.br'
        } as RawStationPayload;
      } catch (err: any) {
        LoggerService.warn('SOURCE', `ANA | ${city.slug} | falha: ${err?.message || err}`);
        return null;
      }
    });

  const results = await Promise.all(fetchPromises);
  return results.filter((r): r is RawStationPayload => r !== null);
}

export async function fetchFromNivelGuaiba(baseUrl: string = 'https://nivelguaiba.com.br', catalogCities: DBCity[] = []): Promise<RawStationPayload[]> {
  const cleanBaseUrl = baseUrl.replace(/\/$/, '');

  const fetchPromises = catalogCities.map(async (city) => {
    // Estrela e Cruzeiro do Sul usam a régua da estação Estrela (Lajeado), conforme o SGB
    const fetchSlug = (city.slug === 'estrela' || city.slug === 'cruzeirodosul') ? 'lajeado' : city.slug;
    const jsonUrl = `${cleanBaseUrl}/${fetchSlug}.json`;
    const publicPageUrl = `${cleanBaseUrl}/${city.slug === 'portoalegre' ? '' : city.slug}`;
    try {
      const response = await fetchWithRetry(jsonUrl, {
        headers: { 'Accept': 'application/json' }
      }, 2, 800, 10000);

      const data = (await response.json()) as Record<string, number>;
      const keys = Object.keys(data).sort((a, b) => parseKeyToTimeMs(a) - parseKeyToTimeMs(b));
      if (keys.length === 0) return null;

      const lastKey = keys[keys.length - 1];
      const latestLevel = Number(data[lastKey]);
      if (isNaN(latestLevel)) return null;

      let tsIso = new Date().toISOString();
      let lastTimeMs = Date.now();
      if (lastKey) {
        const parsedMs = parseKeyToTimeMs(lastKey);
        if (parsedMs > 0) {
          tsIso = new Date(parsedMs).toISOString();
          lastTimeMs = parsedMs;
        }
      }

      // Cálculo exato da variação da última hora (janela de ~60 minutos = 3.600.000 ms)
      let prevLevel = latestLevel;
      let prevTimeMs = lastTimeMs;

      if (keys.length > 1 && lastTimeMs > 0) {
        const target1hTimeMs = lastTimeMs - 60 * 60 * 1000;
        let minDiff = Infinity;

        for (const k of keys) {
          const kTime = parseKeyToTimeMs(k);
          if (kTime === 0) continue;
          const diffFromTarget = Math.abs(kTime - target1hTimeMs);
          if (diffFromTarget < minDiff) {
            minDiff = diffFromTarget;
            prevLevel = Number(data[k]);
            prevTimeMs = kTime;
          }
        }
      }

      const timeDiffHours = (lastTimeMs - prevTimeMs) / (1000 * 60 * 60);
      const levelDiffMeters = latestLevel - prevLevel;
      // Taxa em metros por hora (m/h) com alta precisão
      const rate = (timeDiffHours > 0 && !isNaN(levelDiffMeters))
        ? Number((levelDiffMeters / timeDiffHours).toFixed(4))
        : 0.00;

      let trend: 'subindo' | 'descendo' | 'estavel' = 'estavel';
      if (rate > 0.005) trend = 'subindo';
      else if (rate < -0.005) trend = 'descendo';

      return {
        city: city.name,
        slug: city.slug,
        source_slug: fetchSlug,
        source_url: publicPageUrl,
        api_endpoint: jsonUrl,
        level: latestLevel,
        rate,
        trend,
        ts: tsIso,
        source_origin: 'nivelguaiba.com.br'
      } as RawStationPayload;
    } catch (err: any) {
      LoggerService.warn('SOURCE', `nivelguaiba | ${city.slug} | falha: ${err?.message || err}`);
      return null;
    }
  });

  const rawResults = await Promise.all(fetchPromises);
  return rawResults.filter((r): r is RawStationPayload => r !== null);
}

// ---------------------------------------------------------------------------------------------
// Nível: cadeia de fontes por estação (ANA → Nível Guaíba → Nível dos Rios), só onde há correspondência comprovada
// (ver services/station-sources.ts). Cada função devolve a leitura MAIS RECENTE da fonte com o horário REAL da medição.
// Passam todas pelo portão da fonte (limite de consultas simultâneas, fila, timeout, backoff e disjuntor).
// ---------------------------------------------------------------------------------------------

const brDateStr = (d: Date) => d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });

/** Variação da última hora (m/h) pela leitura mais próxima de 60 min antes da última */
function hourlyRate(points: { ms: number; level: number }[]): { rate: number; trend: 'subindo' | 'descendo' | 'estavel' } {
  const last = points[points.length - 1];
  const target = last.ms - 60 * 60 * 1000;
  let prev = last;
  let minDiff = Infinity;
  for (const p of points) {
    const diff = Math.abs(p.ms - target);
    if (diff < minDiff) { minDiff = diff; prev = p; }
  }
  const hours = (last.ms - prev.ms) / (1000 * 60 * 60);
  const rate = hours > 0 ? Number(((last.level - prev.level) / hours).toFixed(4)) : 0;
  const trend = rate > 0.005 ? 'subindo' : rate < -0.005 ? 'descendo' : 'estavel';
  return { rate, trend };
}

/** ANA: leituras de nível em CENTÍMETROS (confirmado: 86879300 = 1453 cm = 14,53 m); aqui convertidas para metros */
/** Todos os registros com horário válido, em ordem; `level` é null quando o <Nivel> vem vazio/ausente/inválido (ausência de medição, nunca zero) */
export function parseAnaLevelRecords(xml: string): { ms: number; level: number | null }[] {
  const out: { ms: number; level: number | null }[] = [];
  for (const block of xml.matchAll(/<DadosHidrometereologicos[^>]*>([\s\S]*?)<\/DadosHidrometereologicos>/g)) {
    const dt = /<DataHora>\s*([^<]*?)\s*<\/DataHora>/.exec(block[1])?.[1];
    const nivel = /<Nivel>\s*([^<]*?)\s*<\/Nivel>/.exec(block[1])?.[1];
    const ms = dt ? new Date(dt.replace(' ', 'T') + '-03:00').getTime() : NaN;
    if (isNaN(ms)) continue;
    const cm = nivel === undefined || nivel === '' ? NaN : Number(nivel);
    out.push({ ms, level: isNaN(cm) ? null : Number((cm / 100).toFixed(2)) });
  }
  return out.sort((a, b) => a.ms - b.ms);
}

export function parseAnaLevelXml(xml: string): { ms: number; level: number }[] {
  const points: { ms: number; level: number }[] = [];
  for (const block of xml.matchAll(/<DadosHidrometereologicos[^>]*>([\s\S]*?)<\/DadosHidrometereologicos>/g)) {
    const dt = /<DataHora>\s*([^<]*?)\s*<\/DataHora>/.exec(block[1])?.[1];
    const nivel = /<Nivel>\s*([^<]*?)\s*<\/Nivel>/.exec(block[1])?.[1];
    if (!dt || nivel === undefined || nivel === '') continue;
    const levelCm = Number(nivel);
    const ms = new Date(dt.replace(' ', 'T') + '-03:00').getTime();
    if (isNaN(levelCm) || isNaN(ms)) continue;
    points.push({ ms, level: Number((levelCm / 100).toFixed(2)) });
  }
  points.sort((a, b) => a.ms - b.ms);
  return points;
}

export async function fetchAnaLevelReading(code: string, nowMs: number = Date.now()): Promise<SourceReading | null> {
  const dataFim = brDateStr(new Date(nowMs));
  const dataInicio = brDateStr(new Date(nowMs - 24 * 60 * 60 * 1000));
  const apiUrl = `${ANA_BASE_URL}/ServiceANA.asmx/DadosHidrometeorologicos?CodEstacao=${code}&DataInicio=${encodeURIComponent(dataInicio)}&DataFim=${encodeURIComponent(dataFim)}`;
  const xml = await anaGate.fetchText(apiUrl, { headers: { Accept: 'application/xml' } }, { priority: 0, station: code });
  const points = parseAnaLevelXml(xml);
  if (points.length === 0) return null;
  const last = points[points.length - 1];
  const { rate, trend } = hourlyRate(points);
  // Registro IMEDIATAMENTE anterior (horário distinto) da MESMA resposta, contando os de <Nivel> vazio: se ele for vazio, não há duas leituras
  // consecutivas e o zero não é confirmado (ver isZeroConfirmed).
  const rawBefore = parseAnaLevelRecords(xml).filter((p) => p.ms < last.ms).pop();
  const before = rawBefore && rawBefore.level !== null ? { level: rawBefore.level, ms: rawBefore.ms } : undefined;
  return {
    source: 'ana', ref: code, level: last.level, tsMs: last.ms, rate, trend, sourceUrl: 'https://www.sgb.gov.br/sace/', apiEndpoint: apiUrl,
    ...(before ? { confirmation: { source: 'ana' as const, ref: code, level: before.level, tsMs: before.ms } } : {})
  };
}

export async function fetchGuaibaLevelReading(baseUrl: string, file: string): Promise<SourceReading | null> {
  const clean = baseUrl.replace(/\/$/, '');
  const jsonUrl = `${clean}/${file}.json`;
  const text = await guaibaGate.fetchText(jsonUrl, { headers: { Accept: 'application/json' } }, { priority: 0, station: file });
  let data: Record<string, number>;
  try {
    data = JSON.parse(text);
  } catch {
    throw new SourceError('invalid', 'resposta não é JSON');
  }
  if (!data || typeof data !== 'object') throw new SourceError('invalid', 'JSON inesperado');
  const points = Object.keys(data)
    .map((k) => ({ ms: parseKeyToTimeMs(k), level: Number(data[k]) }))
    .filter((p) => p.ms > 0 && !isNaN(p.level))
    .sort((a, b) => a.ms - b.ms);
  if (points.length === 0) return null;
  const last = points[points.length - 1];
  const { rate, trend } = hourlyRate(points);
  return { source: 'nivelguaiba', ref: file, level: last.level, tsMs: last.ms, rate, trend, sourceUrl: `${clean}/${file}`, apiEndpoint: jsonUrl };
}

// A lista da niveldosrios traz todas as estações: uma consulta serve a todas (memória curta; falha não fica guardada)
let riosListMemo: { at: number; promise: Promise<Map<string, any>> } | null = null;
async function fetchRiosList(baseUrl: string): Promise<Map<string, any>> {
  const now = Date.now();
  if (riosListMemo && now - riosListMemo.at < 60_000) return riosListMemo.promise;
  const clean = baseUrl.replace(/\/$/, '');
  const promise = (async () => {
    const text = await riosGate.fetchText(`${clean}/api/stations`, { headers: { Accept: 'application/json' } }, { priority: 0, station: 'lista' });
    let payload: any;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new SourceError('invalid', 'resposta não é JSON');
    }
    const arr: any[] = Array.isArray(payload?.stations) ? payload.stations : Array.isArray(payload) ? payload : [];
    const map = new Map<string, any>();
    for (const st of arr) if (st && typeof st.slug === 'string') map.set(st.slug, st);
    return map;
  })();
  riosListMemo = { at: now, promise };
  promise.catch(() => { if (riosListMemo && riosListMemo.promise === promise) riosListMemo = null; });
  return promise;
}

/** Só para os testes: esquece a lista guardada da niveldosrios */
export function resetLevelSourceCaches(): void {
  riosListMemo = null;
}

export async function fetchRiosLevelReading(baseUrl: string, slug: string): Promise<SourceReading | null> {
  const clean = baseUrl.replace(/\/$/, '');
  const list = await fetchRiosList(baseUrl);
  const st = list.get(slug);
  if (!st) return null;
  const level = Number(st.level);
  // HORÁRIO REAL: `readingAt` (horário de Brasília da medição). `ts` é a hora da consulta e NUNCA é usado como medição.
  const readingAt = typeof st.readingAt === 'string' ? st.readingAt : '';
  const tsMs = readingAt ? new Date(withBrasiliaOffset(readingAt)).getTime() : 0;
  return {
    source: 'niveldosrios',
    ref: slug,
    level,
    tsMs: isNaN(tsMs) ? 0 : tsMs,
    rate: typeof st.rate === 'number' ? st.rate : undefined,
    sourceUrl: typeof st.url === 'string' ? st.url : clean,
    apiEndpoint: `${clean}/api/stations`
  };
}

/** Limites da validação e da escolha da leitura (valores padrão; variáveis de ambiente opcionais) */
export function levelResolveOptions(nowMs: number = Date.now()): ResolveOptions {
  const env = (n: string, d: number) => (process.env[n] !== undefined && process.env[n] !== '' && Number.isFinite(Number(process.env[n])) ? Number(process.env[n]) : d);
  return {
    ...DEFAULT_RESOLVE,
    nowMs,
    freshMs: env('LEVEL_FRESH_MIN', 45) * 60_000,
    maxAgeMs: env('LEVEL_MAX_AGE_H', 12) * 3_600_000,
    maxFallbackDivergenceM: env('FALLBACK_MAX_DIVERGENCE_M', 0.3),
    zeroConfirmMaxGapMs: env('ZERO_CONFIRM_MAX_GAP_MIN', 60) * 60_000
  };
}

export function makeLevelFetcher(guaibaBase: string, riosBase: string, nowMs: () => number = Date.now) {
  return async (b: Binding): Promise<SourceReading | null> => {
    if (b.source === 'ana') return fetchAnaLevelReading(b.ref, nowMs());
    if (b.source === 'nivelguaiba') return fetchGuaibaLevelReading(guaibaBase, b.ref);
    return fetchRiosLevelReading(riosBase, b.ref);
  };
}

export function formatLastUpdated(): string {
  const now = new Date();
  const timeStr = now.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
  return `Atualizado às ${timeStr}`;
}

export class RiverCollector {
  private static PREFIX = 'RiverCollector';

  public static async executeCollection(): Promise<{
    success: boolean;
    durationMs: number;
    updatedCount: number;
    skippedCount: number;
    citiesUpdatedCount: number;
    errorsCount: number;
    errors: string[];
    status: 'sucesso' | 'warning' | 'erro';
  }> {
    const startTime = Date.now();
    let updatedCount = 0;
    let skippedCount = 0;
    let errorsCount = 0;
    let citiesUpdatedCount = 0;
    let sourcesSuccessCount = 0;
    let sourcesFailedCount = 0;
    const errors: string[] = [];

    const riosBaseUrl = (process.env.OFFICIAL_SOURCE_URL || 'https://niveldosrios.guerreirosdohumaita.com.br/').replace(/\/$/, '');
    const guaibaBaseUrl = (process.env.GUAIBASOURCE_URL || 'https://nivelguaiba.com.br/').replace(/\/$/, '');

    try {
      // 1. Obter cidades existentes
      const existingCities = await SupabaseService.fetchExistingCities();
      const existingCitiesBySlug = new Map<string, DBCity>();
      for (const c of existingCities) {
        if (c.slug) existingCitiesBySlug.set(c.slug, c);
      }

      // 2. Garantir catálogo oficial no Supabase
      const activeCities: DBCity[] = [];
      for (const catalogCity of OFFICIAL_CATALOG_CITIES) {
        let currentCity = existingCitiesBySlug.get(catalogCity.slug);
        if (!currentCity) {
          const inserted = await SupabaseService.upsertCatalogCity(catalogCity);
          if (inserted) {
            currentCity = inserted;
            existingCitiesBySlug.set(catalogCity.slug, currentCity);
          }
        }
        if (currentCity) {
          activeCities.push(currentCity);
        }
      }

      const citiesBySlugMap = new Map<string, DBCity>();
      for (const c of activeCities) {
        if (c.slug) citiesBySlugMap.set(c.slug, c);
      }

      // 3. Garantir estações vinculadas
      await SupabaseService.ensureStations(OFFICIAL_CATALOG_CITIES, citiesBySlugMap);

      const dbStations = await SupabaseService.fetchActiveStations();
      const stationsByCityIdMap = new Map<string, DBStation>();
      for (const st of dbStations) {
        if (st.city_id && !stationsByCityIdMap.has(st.city_id)) {
          stationsByCityIdMap.set(st.city_id, st);
        }
      }

      // 4. Buscar medições: UMA cadeia de fontes por estação (ANA → Nível Guaíba → Nível dos Rios), em sequência e só onde há
      // correspondência comprovada (services/station-sources.ts). Não se consulta as três fontes para todas as estações.
      // As consultas saem escalonadas dentro do intervalo e passam pelo portão de cada fonte (concorrência, fila, backoff, disjuntor).
      const baselineStationIds = dbStations.map((s) => s.id).filter(isValidUuid);
      const latestByStation = await SupabaseService.fetchLatestReadingsByStation(baselineStationIds);
      const fetchLevel = makeLevelFetcher(guaibaBaseUrl, riosBaseUrl);
      const chainCities = activeCities.filter((c) => STATION_RULES[c.slug]);
      const spreadMs = Math.max(0, Number(process.env.SOURCE_SPREAD_MS ?? 20000) || 0);
      const resolutions = new Map<string, Resolution>();
      const cycleStart = Date.now();

      await Promise.all(
        chainCities.map(async (city, i) => {
          // Escalonamento: a primeira consulta de cada estação sai em um ponto diferente de uma janela curta do intervalo
          if (spreadMs > 0 && chainCities.length > 1) await new Promise((res) => setTimeout(res, Math.round((i * spreadMs) / chainCities.length)));
          const station = stationsByCityIdMap.get(city.id);
          const last = station ? latestByStation.get(station.id) : undefined;
          try {
            const resolution = await resolveStation(STATION_RULES[city.slug], fetchLevel, levelResolveOptions(), last ? { level: last.level, tsMs: last.tsMs } : null);
            resolutions.set(city.slug, resolution);
          } catch (err: any) {
            // Uma estação com problema inesperado não derruba as demais
            LoggerService.warn('FONTE', JSON.stringify({ evento: 'estacao_falhou', estacao: city.slug, erro: String(err?.message || err).slice(0, 120) }));
          }
        })
      );

      const rawPayloads: RawStationPayload[] = [];
      const perSource = new Map<string, { attempts: number; responded: number; failed: number; lastFail?: string; used: number }>();
      let contingencyCount = 0, staleCount = 0, noDataCount = 0;
      for (const city of chainCities) {
        const res = resolutions.get(city.slug);
        if (!res) continue;
        for (const a of res.attempts) {
          const s = perSource.get(a.source) || { attempts: 0, responded: 0, failed: 0, used: 0 };
          s.attempts++;
          if (a.outcome === 'falha_da_fonte') { s.failed++; s.lastFail = a.failKind; } else s.responded++;
          perSource.set(a.source, s);
        }
        if (!res.chosen) {
          noDataCount++;
          LoggerService.warn('FONTE', JSON.stringify({ evento: 'sem_leitura_valida', estacao: city.slug, tentativas: res.attempts.map((a) => `${a.source}:${a.outcome}${a.failKind ? '/' + a.failKind : ''}`) }));
          continue;
        }
        const chosen = res.chosen;
        perSource.get(chosen.source)!.used++;
        if (res.contingency) {
          contingencyCount++;
          LoggerService.warn('FONTE', JSON.stringify({ evento: 'fonte_alternativa', estacao: city.slug, usada: chosen.source, tentativas: res.attempts.map((a) => `${a.source}:${a.outcome}${a.failKind ? '/' + a.failKind : ''}`) }));
        }
        if (res.stale) {
          staleCount++;
          LoggerService.warn('FONTE', JSON.stringify({ evento: 'leitura_antiga', estacao: city.slug, fonte: chosen.source, idadeMin: Math.round((Date.now() - chosen.tsMs) / 60000) }));
        }
        rawPayloads.push({
          city: city.name,
          slug: city.slug,
          source_slug: chosen.ref,
          source_url: chosen.sourceUrl,
          api_endpoint: chosen.apiEndpoint,
          level: chosen.level,
          rate: chosen.rate ?? 0,
          trend: chosen.trend,
          ts: new Date(chosen.tsMs).toISOString(),
          source_origin: SOURCE_ORIGIN[chosen.source],
          chain_selected: true
        } as any);
      }
      for (const [source, s] of perSource) {
        const ok = s.responded > 0;
        if (ok) sourcesSuccessCount++; else sourcesFailedCount++;
        HealthService.recordSource(SOURCE_ORIGIN[source as keyof typeof SOURCE_ORIGIN], ok, s.used, Date.now() - cycleStart, ok ? undefined : s.lastFail);
      }
      LoggerService.info('FONTE', JSON.stringify({
        evento: 'ciclo_nivel',
        estacoes: chainCities.length,
        leituras: rawPayloads.length,
        usadas: Object.fromEntries([...perSource].map(([k, v]) => [k, v.used])),
        falhasPorFonte: Object.fromEntries([...perSource].map(([k, v]) => [k, v.failed])),
        alternativas: contingencyCount,
        antigas: staleCount,
        semLeituraValida: noDataCount,
        ms: Date.now() - cycleStart
      }));

      // Frescor por estação (só registro e /health). Agora todas as leituras trazem o horário REAL da medição.
      HealthService.setStationFreshness(rawPayloads);

      // 5. Carregar histórico para deduplicação
      const allStationIds = dbStations.map((s) => s.id).filter(isValidUuid);
      const existingReadingsSet = await SupabaseService.fetchRecentReadingsSet(allStationIds);

      const readingsToInsert: any[] = [];

      // Candidatos desta rodada: primeiro calcula tudo, só grava depois do filtro de salto isolado
      // (6b, logo abaixo) — assim dá pra comparar o salto de cada estação com o das outras da mesma
      // bacia coletadas no mesmo ciclo, antes de decidir se aceita ou rejeita.
      interface Candidate {
        targetCity: DBCity;
        cityId: string;
        stationId: string;
        currentLevel: number;
        previousLevel: number | null;
        /** Idade do último nível gravado da cidade (ms); null se desconhecida */
        previousAgeMs: number | null;
        delta: number | null;
        recordedAt: string;
        rateInMeters: number;
        trend: 'subindo' | 'descendo' | 'estavel';
        statusLevel: 'normal' | 'atencao' | 'alerta' | 'inundacao';
        sourceOrigin: string;
        basin: string;
      }
      const candidates: Candidate[] = [];

      // 6. Processar e Validar payloads
      for (const rawPayload of rawPayloads) {
        try {
          const validation = ValidationService.validateMeasurement(rawPayload);
          if (!validation.isValid || !validation.sanitizedPayload) {
            errorsCount++;
            errors.push(...validation.errors);
            continue;
          }

          const stPayload = validation.sanitizedPayload;
          const payloadCityName = stPayload.city || stPayload.name || '';
          const rawKey = stPayload.slug || payloadCityName;
          const sourceOrigin = stPayload.source_origin || 'niveldosrios.guerreirosdohumaita.com.br';

          const matchResult = findOfficialCityMatch(rawKey, activeCities);
          if (!matchResult) continue;

          // Cidades cujas fontes usam réguas diferentes: só uma delas é a régua das cotas oficiais.
          // Roca Sales: a niveldosrios devolve a régua de Encantado. Porto Alegre: a nivelguaiba lê o Gasômetro
          // (zero 40 cm acima do Cais Mauá, usado nas cotas). Cachoeira do Sul: régua Passo São Lourenço, direto da telemetria ANA/SGB (cota de inundação 9,00 m).
          // Encantado: lido direto da ANA (estação 86720000). A niveldosrios repassa essa estação em centímetros rotulados
          // como metros (60 cm vira "60 m" e, quando ≤ 40, passava como nível válido: 17 e 40 m com o rio em ~0,6 m).
          const PREFERRED_SOURCE: Record<string, string> = { encantado: 'ana.gov.br', rocasales: 'nivelguaiba', portoalegre: 'niveldosrios', cachoeiradosul: 'ana.gov.br' };
          const preferredSource = PREFERRED_SOURCE[matchResult.city.slug];
          if (preferredSource && !(rawPayload as any).chain_selected && !sourceOrigin.includes(preferredSource)) continue;

          const targetCity = citiesBySlugMap.get(matchResult.city.slug) || matchResult.city;
          const cityId = targetCity.id;

          if (!isValidUuid(cityId)) continue;

          const matchedStation = stationsByCityIdMap.get(cityId);
          if (!matchedStation || !isValidUuid(matchedStation.id)) continue;

          const stationId = matchedStation.id;

          // Nunca deixa uma leitura mais antiga (ou igual) substituir a mais nova já gravada desta estação
          const baseline = latestByStation.get(stationId);
          if (baseline && new Date(stPayload.ts || 0).getTime() <= baseline.tsMs) {
            skippedCount++;
            // A fonte respondeu com leitura VÁLIDA (já validada na cadeia), só não há medição mais nova: a consulta foi bem-sucedida,
            // então registra o horário dela (checked_at) sem mexer em nível nem no horário da medição.
            await SupabaseService.touchCityCheckTime(cityId, new Date().toISOString());
            continue;
          }

          const currentLevel = Number(stPayload.level.toFixed(2));
          const recordedAt = stPayload.ts || new Date().toISOString();

          // Normalização da taxa de variação (m/h com alta precisão)
          let rateInMeters = 0.00;
          if (typeof stPayload.rate === 'number' && !isNaN(stPayload.rate)) {
            // Se a taxa for informada em cm/h (ex: -3.5 ou 3.5), converte para m/h (-0.035)
            if (Math.abs(stPayload.rate) >= 1.0) {
              rateInMeters = Number((stPayload.rate / 100).toFixed(4));
            } else {
              rateInMeters = Number(stPayload.rate.toFixed(4));
            }
          }

          // Se a taxa for zero, realiza busca retroativa de ~60 min nas medições recentes do banco
          if (rateInMeters === 0.00) {
            const recentStationReadings = await SupabaseService.fetchRecentStationReadings(stationId, 30);
            if (recentStationReadings && recentStationReadings.length > 0) {
              const currentMs = new Date(recordedAt).getTime();
              const target1hMs = currentMs - 60 * 60 * 1000;
              let closestReading: any = null;
              let minDiff = Infinity;

              for (const r of recentStationReadings) {
                const rMs = new Date(r.recorded_at).getTime();
                if (isNaN(rMs)) continue;
                const diffFromTarget = Math.abs(rMs - target1hMs);
                if (diffFromTarget < minDiff) {
                  minDiff = diffFromTarget;
                  closestReading = r;
                }
              }

              if (closestReading) {
                const closestMs = new Date(closestReading.recorded_at).getTime();
                const dtHours = (currentMs - closestMs) / (1000 * 60 * 60);
                if (dtHours > 0) {
                  const diffMeters = currentLevel - Number(closestReading.level);
                  rateInMeters = Number((diffMeters / dtHours).toFixed(4));
                }
              }
            }
          }

          const trend = stPayload.trend || (rateInMeters > 0.005 ? 'subindo' : rateInMeters < -0.005 ? 'descendo' : 'estavel');

          const th = getCityThresholds(targetCity.name);
          let statusLevel: 'normal' | 'atencao' | 'alerta' | 'inundacao' = stPayload.status || 'normal';
          if (NO_COTAS_SLUGS.has(targetCity.slug)) statusLevel = 'normal'; // sem cotas conhecidas: só nível
          else if (currentLevel >= th.flood) statusLevel = 'inundacao';
          else if (currentLevel >= th.alert) statusLevel = 'alerta';
          else if (currentLevel >= th.attention) statusLevel = 'atencao';

          // Estação que nunca teve leitura gravada (sem last_updated): o current_level é só o valor inicial da linha, não uma
          // referência. Sem isso, a primeira leitura de uma régua nova (ex.: Forqueta, 16 m contra o 3,00 inicial) seria rejeitada como "salto suspeito".
          const neverMeasured = !targetCity.last_updated;
          const previousLevel = !neverMeasured && typeof targetCity.current_level === 'number' && !isNaN(targetCity.current_level) ? targetCity.current_level : null;
          const delta = previousLevel !== null ? Number((currentLevel - previousLevel).toFixed(2)) : null;
          const updatedMs = targetCity.updated_at ? new Date(targetCity.updated_at).getTime() : NaN;
          const previousAgeMs = isNaN(updatedMs) ? null : Math.max(0, Date.now() - updatedMs);

          candidates.push({
            targetCity,
            cityId,
            stationId,
            currentLevel,
            previousLevel,
            previousAgeMs,
            delta,
            recordedAt,
            rateInMeters,
            trend,
            statusLevel,
            sourceOrigin,
            // Bacia do catálogo oficial (cities.basin vem vazio no banco: antes tudo caía em 'taquari' e estações
            // de bacias diferentes "confirmavam" o salto umas das outras)
            basin: OFFICIAL_CATALOG_CITIES.find((c) => c.slug === targetCity.slug)?.basin || targetCity.basin || 'taquari'
          });
        } catch (stErr: any) {
          errorsCount++;
          errors.push(stErr.message);
        }
      }

      // 6b. Filtro de salto isolado: uma estação não pode saltar muito sozinha. Nível de rio sobe de
      // forma correlacionada nas estações vizinhas da mesma bacia (chuva/cheia afeta uma região, não um
      // sensor isolado); um salto muito acima do normal SEM nenhuma outra estação da bacia se mexendo
      // na mesma direção é sinal de falha de leitura na fonte (ex.: Cachoeira do Sul pulando de 7,16 m
      // para 21,00 m e voltando ao normal na medição seguinte). Não dá para "impedir" o valor ruim de
      // chegar da fonte, mas dá para não aceitá-lo sem essa confirmação cruzada.
      const SUDDEN_JUMP_THRESHOLD_M = 2.0; // acima disso, exige confirmação de outra estação da bacia
      const COROBORATION_FRACTION = 0.3; // a "confirmação" precisa ser de pelo menos 30% do salto suspeito
      // O filtro compara com o último nível gravado. Se esse nível é antigo (a cidade ficou sem atualizar), ele não é
      // mais referência confiável: uma leitura rejeitada contra um valor falso de dias atrás nunca seria aceita.
      const JUMP_BASELINE_MAX_AGE_MS = 3 * 60 * 60 * 1000;

      const isCorroborated = (candidate: Candidate): boolean => {
        const minCorobDelta = Math.abs(candidate.delta!) * COROBORATION_FRACTION;
        const sign = Math.sign(candidate.delta!);
        return candidates.some(
          (c) => c !== candidate && c.basin === candidate.basin && c.delta !== null && Math.sign(c.delta) === sign && Math.abs(c.delta) >= minCorobDelta
        );
      };

      for (const candidate of candidates) {
        const { targetCity, cityId, stationId, currentLevel, previousLevel, previousAgeMs, delta, recordedAt, rateInMeters, trend, statusLevel, sourceOrigin, basin } = candidate;

        const baselineIsFresh = previousAgeMs === null || previousAgeMs < JUMP_BASELINE_MAX_AGE_MS;
        if (delta !== null && Math.abs(delta) >= SUDDEN_JUMP_THRESHOLD_M && !baselineIsFresh && !isCorroborated(candidate)) {
          LoggerService.info(this.PREFIX, `${targetCity.name}: variação de ${delta.toFixed(2)}m aceita — o nível anterior (${previousLevel!.toFixed(2)}m) tem ${Math.round(previousAgeMs! / 3600000)}h e não serve de referência`);
        }
        if (delta !== null && Math.abs(delta) >= SUDDEN_JUMP_THRESHOLD_M && baselineIsFresh && !isCorroborated(candidate)) {
          errorsCount++;
          const msg = `Salto suspeito rejeitado: ${targetCity.name} foi de ${previousLevel!.toFixed(2)}m para ${currentLevel.toFixed(2)}m (${delta > 0 ? '+' : ''}${delta.toFixed(2)}m) sem nenhuma outra estação da bacia "${basin}" se mexendo na mesma direção — provável falha da fonte, leitura ignorada (nível anterior mantido).`;
          errors.push(msg);
          LoggerService.warn(this.PREFIX, msg);
          continue;
        }

        const lastUpdatedText = formatLastUpdated();

        // Atualizar estado da cidade no Supabase
        const updatedOk = await SupabaseService.updateCityState(cityId, {
          current_level: currentLevel,
          trend,
          rate_of_change: rateInMeters,
          status_level: statusLevel,
          last_updated: lastUpdatedText,
          updated_at: new Date().toISOString(),
          river: targetCity.river,
          basin: targetCity.basin,
          source_origin: sourceOrigin,
        });

        if (updatedOk) {
          citiesUpdatedCount++;
        }

        // Deduplicação em memória
        if (ValidationService.isDuplicateReading(stationId, recordedAt, existingReadingsSet)) {
          skippedCount++;
        } else {
          existingReadingsSet.add(`${stationId}_${recordedAt}`);
          readingsToInsert.push({
            station_id: stationId,
            city_id: cityId,
            level: currentLevel,
            trend,
            rate_of_change: rateInMeters,
            recorded_at: recordedAt,
            source_origin: sourceOrigin,
            basin: targetCity.basin || 'taquari',
            river_name: targetCity.river || 'Rio Taquari'
          });
        }
      }

      // 7. Inserção em lote
      if (readingsToInsert.length > 0) {
        const batchOk = await SupabaseService.batchInsertRiverLevels(readingsToInsert);
        if (!batchOk) {
          errors.push('Erro na inserção em lote no banco Supabase.');
          errorsCount++;
        } else {
          updatedCount = readingsToInsert.length;
        }
      }

      const durationMs = Date.now() - startTime;
      const finalStatus = errorsCount > 0 ? (updatedCount > 0 ? 'warning' : 'erro') : 'sucesso';

      await AuditService.recordExecution({
        durationMs,
        updatedCount,
        skippedCount,
        citiesUpdatedCount,
        sourcesSuccessCount,
        sourcesFailedCount,
        measurementsReceived: rawPayloads.length,
        errorsCount,
        errors,
        status: finalStatus,
        executor: 'river-monitor-worker'
      });

      return {
        success: finalStatus !== 'erro',
        durationMs,
        updatedCount,
        skippedCount,
        citiesUpdatedCount,
        errorsCount,
        errors,
        status: finalStatus
      };
    } catch (err: any) {
      const durationMs = Date.now() - startTime;
      const errMsg = `Falha crítica no coletor: ${err.message}`;
      LoggerService.error(this.PREFIX, errMsg);

      await AuditService.recordExecution({
        durationMs,
        updatedCount: 0,
        skippedCount: 0,
        citiesUpdatedCount: 0,
        sourcesSuccessCount,
        sourcesFailedCount,
        measurementsReceived: 0,
        errorsCount: errorsCount + 1,
        errors: [...errors, errMsg],
        status: 'erro',
        executor: 'river-monitor-worker'
      });

      return {
        success: false,
        durationMs,
        updatedCount: 0,
        skippedCount: 0,
        citiesUpdatedCount: 0,
        errorsCount: errorsCount + 1,
        errors: [...errors, errMsg],
        status: 'erro'
      };
    }
  }
}
