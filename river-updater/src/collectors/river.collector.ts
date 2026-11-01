import { LoggerService } from '../logs/logger.service.js';
import { SupabaseService, DBCity, DBStation } from '../services/supabase.service.js';
import { ValidationService, RawStationPayload } from '../services/validation.service.js';
import { AuditService } from '../services/audit.service.js';
import { HealthService } from '../services/health.service.js';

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
  'Bom Retiro do Sul': { normal: 13.0, attention: 15.0, alert: 17.0, flood: 19.0 },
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

export function getCityThresholds(cityName: string) {
  return CITY_THRESHOLDS[cityName] || { normal: 3.0, attention: 5.0, alert: 7.0, flood: 9.0 };
}

export const OFFICIAL_CATALOG_CITIES: Omit<DBCity, 'id'>[] = [
  // VALE DO TAQUARI
  { name: 'Santa Tereza', slug: 'santatereza', river: 'Rio Taquari', basin: 'taquari', latitude: -29.1678, longitude: -51.7331, active: true, ordem: 0 },
  { name: 'Linha José Júlio', slug: 'linhajosejulio', river: 'Rio das Antas', basin: 'taquari', latitude: -29.0645, longitude: -51.6852, active: true, ordem: 1 },
  { name: 'Passo Carreiro', slug: 'passocarreiro', river: 'Rio Carreiro', basin: 'taquari', latitude: -28.7183, longitude: -51.9344, active: true, ordem: 2 },
  { name: 'Linha Colombo', slug: 'linhacolombo', river: 'Rio Guaporé', basin: 'taquari', latitude: -28.8458, longitude: -51.8906, active: true, ordem: 3 },
  { name: 'Passo Tainhas', slug: 'passotainhas', river: 'Rio Tainhas', basin: 'taquari', latitude: -28.9812, longitude: -50.5233, active: true, ordem: 4 },
  { name: 'Barra do Fão', slug: 'barradofao', river: 'Rio Forqueta', basin: 'taquari', latitude: -29.2783, longitude: -52.0514, active: true, ordem: 5 },
  { name: 'Porto Mariante', slug: 'portomariante', river: 'Rio Taquari', basin: 'taquari', latitude: -29.6842, longitude: -52.0833, active: true, ordem: 13 },
  { name: 'Muçum', slug: 'mucum', river: 'Rio Taquari', basin: 'taquari', latitude: -29.1672, longitude: -51.8661, active: true, ordem: 1 },
  { name: 'Encantado', slug: 'encantado', river: 'Rio Taquari', basin: 'taquari', latitude: -29.2372, longitude: -51.8708, active: true, ordem: 2 },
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
  { name: 'Taquari', slug: 'taquari', river: 'Rio Taquari', basin: 'guaiba', latitude: -29.7997, longitude: -51.8592, active: true, ordem: 12 },
  { name: 'Taquara', slug: 'taquara', river: 'Rio dos Sinos', basin: 'guaiba', latitude: -29.6506, longitude: -50.7803, active: true, ordem: 13 },
  { name: 'Cachoeira do Sul', slug: 'cachoeiradosul', river: 'Rio Jacuí', basin: 'guaiba', latitude: -30.0392, longitude: -52.8933, active: true, ordem: 14 },
  { name: 'Dona Francisca', slug: 'donafrancisca', river: 'Rio Jacuí', basin: 'guaiba', latitude: -29.6169, longitude: -53.3628, active: true, ordem: 15 },
  { name: 'Feliz', slug: 'feliz', river: 'Rio Caí', basin: 'guaiba', latitude: -29.4517, longitude: -51.3050, active: true, ordem: 16 },
  { name: 'Rio Pardo', slug: 'riopardo', river: 'Rio Jacuí', basin: 'guaiba', latitude: -29.9897, longitude: -52.3783, active: true, ordem: 17 }
];

OFFICIAL_CATALOG_CITIES.forEach((c) => {
  const th = getCityThresholds(c.name);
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
  santatereza: '86472600'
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
  let reason = 'sem resposta';
  for (let attempt = 1; attempt <= 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(url, { headers: { Accept: 'application/xml' }, signal: controller.signal });
      if (response.ok) return await response.text();
      reason = `HTTP ${response.status}`;
      if (response.status < 500 && response.status !== 429) break;
    } catch (err: any) {
      reason = err?.name === 'AbortError' ? 'TIMEOUT 20000ms' : `erro de rede: ${err?.cause?.code || err?.message || err}`;
    } finally {
      clearTimeout(timer);
    }
    if (attempt < 2) await new Promise((res) => setTimeout(res, 800));
  }
  throw new Error(reason);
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
      .filter((city) => ANA_RAIN_STATION_CODES[city.slug])
      .map(async (city) => {
        const apiUrl = `https://telemetriaws1.ana.gov.br/ServiceANA.asmx/DadosHidrometeorologicos?CodEstacao=${ANA_RAIN_STATION_CODES[city.slug]}&DataInicio=${encodeURIComponent(dataInicio)}&DataFim=${encodeURIComponent(dataFim)}`;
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
  cotipora: 'DCRS-00057'
};

// Todas as 12 cabeceiras do Taquari-Antas (5 já existentes do SGB/SACE + 7 novas da Defesa Civil
// RS). `cities.basin_section` não existe de fato no banco (é só um campo do frontend, mesclado com
// initialData.ts por slug) — por isso a lista fica hardcoded aqui, igual aos mapas de código acima.
export const HEADWATER_SLUGS = [
  'santatereza', 'linhajosejulio', 'passocarreiro', 'linhacolombo', 'passotainhas',
  ...Object.keys(DEFESA_CIVIL_STATION_CODES)
];

const DEFESA_CIVIL_CLIENT = 'casa-militar-defesa-civil-rs';
const DEFESA_CIVIL_MAX_AGE_MS = 3 * 60 * 60 * 1000;

export interface DefesaCivilRain {
  rain1h: number;
  rain6h: number;
  rain24h: number;
  rain72h: number;
  lastMs: number;
}

/**
 * Chuva MEDIDA pela Rede Hidrometeorológica da Defesa Civil RS, por slug de cidade. Ao contrário da
 * ANA (que devolve incrementos de 15 min e exige somar), essa API já devolve os acumulados prontos
 * (h001, h006, h024, h072) por estação, numa única requisição para todos os códigos de uma vez.
 */
export async function fetchDefesaCivilRain(catalogCities: DBCity[] = [], failures?: Map<string, string>): Promise<Map<string, DefesaCivilRain>> {
  const out = new Map<string, DefesaCivilRain>();
  const bySlug = new Map(catalogCities.map((c) => [c.slug, c] as const));
  const wanted = Object.entries(DEFESA_CIVIL_STATION_CODES).filter(([slug]) => bySlug.has(slug));
  if (wanted.length === 0) return out;

  const codes = wanted.map(([, code]) => code);
  const query = `query Discover($codes: [String!]!, $clients: [String!]!) {
    tags_data(station: $codes, clients: $clients) {
      qualle_meteorologia {
        codigo
        timestamp
        data { chuva { acumulado { h001 { value } h006 { value } h024 { value } h072 { value } } } }
      }
    }
  }`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    let response: Response;
    try {
      response = await fetch('https://redehidrometeorologica.defesacivil.rs.gov.br/graphql', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, variables: { codes, clients: [DEFESA_CIVIL_CLIENT] } }),
        signal: controller.signal
      });
    } finally {
      clearTimeout(timer);
    }
    const text = await response.text();
    if (!response.ok) throw new Error(`HTTP ${response.status} - ${text.slice(0, 200)}`);
    const json = JSON.parse(text);
    if (json.errors) throw new Error(`GraphQL: ${JSON.stringify(json.errors).slice(0, 200)}`);

    const stations: any[] = json?.data?.tags_data?.qualle_meteorologia || [];
    const byCode = new Map(stations.map((s) => [s.codigo, s] as const));
    const nowMs = Date.now();

    for (const [slug, code] of wanted) {
      const station = byCode.get(code);
      if (!station) {
        failures?.set(slug, `Defesa Civil RS sem estação para ${code}`);
        continue;
      }
      const lastMs = new Date(station.timestamp).getTime();
      if (isNaN(lastMs) || nowMs - lastMs > DEFESA_CIVIL_MAX_AGE_MS) {
        failures?.set(slug, `última leitura da Defesa Civil RS com mais de ${DEFESA_CIVIL_MAX_AGE_MS / 3600000}h`);
        continue;
      }
      const acumulado = station.data?.chuva?.acumulado || {};
      const num = (v: any) => (typeof v?.value === 'number' && !isNaN(v.value) ? v.value : null);
      const rain1h = num(acumulado.h001);
      const rain6h = num(acumulado.h006);
      const rain24h = num(acumulado.h024);
      const rain72h = num(acumulado.h072);
      if (rain24h === null) {
        failures?.set(slug, 'Defesa Civil RS sem chuva acumulada de 24h');
        continue;
      }
      out.set(slug, { rain1h: rain1h ?? 0, rain6h: rain6h ?? 0, rain24h, rain72h: rain72h ?? rain24h, lastMs });
    }
  } catch (err: any) {
    for (const [slug] of wanted) failures?.set(slug, err?.message || String(err));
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
export async function fetchAnaRainWindow(stationCode: string, fromMs: number, toMs: number): Promise<AnaRainWindow | null> {
  const brDate = (ms: number) => new Date(ms).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  // Um dia de folga de cada lado: a API da ANA recorta por dia civil, não por hora exata
  const dataInicio = brDate(fromMs - 24 * 60 * 60 * 1000);
  const dataFim = brDate(toMs + 24 * 60 * 60 * 1000);
  const apiUrl = `https://telemetriaws1.ana.gov.br/ServiceANA.asmx/DadosHidrometeorologicos?CodEstacao=${stationCode}&DataInicio=${encodeURIComponent(dataInicio)}&DataFim=${encodeURIComponent(dataFim)}`;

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
      const apiUrl = `https://telemetriaws1.ana.gov.br/ServiceANA.asmx/DadosHidrometeorologicos?CodEstacao=${code}&DataInicio=${encodeURIComponent(dataInicio)}&DataFim=${encodeURIComponent(dataFim)}`;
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

    const dataSources = [
      {
        name: 'niveldosrios.guerreirosdohumaita.com.br',
        url: (process.env.OFFICIAL_SOURCE_URL || 'https://niveldosrios.guerreirosdohumaita.com.br/').replace(/\/$/, '')
      },
      {
        name: 'nivelguaiba.com.br',
        url: (process.env.GUAIBASOURCE_URL || 'https://nivelguaiba.com.br/').replace(/\/$/, '')
      },
      {
        name: 'telemetria.ana.gov.br',
        url: 'https://telemetriaws1.ana.gov.br'
      }
    ];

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

      // 4. Buscar medições das fontes externas
      const fetchPromises = dataSources.map(async (source) => {
        const sourceStart = Date.now();
        try {
          let items: RawStationPayload[] = [];
          if (source.name.includes('nivelguaiba') || source.url.includes('nivelguaiba')) {
            items = await fetchFromNivelGuaiba(source.url, activeCities);
          } else if (source.name.includes('ana.gov.br')) {
            items = await fetchFromANA(activeCities);
          } else {
            const endpoint = `${source.url}/api/stations`;
            const response = await fetchWithRetry(endpoint, {
              headers: { 'Accept': 'application/json' }
            }, 2, 800, 10000);

            const payload: any = await response.json();
            items = Array.isArray(payload?.stations)
              ? payload.stations
              : Array.isArray(payload)
              ? payload
              : [];

            items = items.map((st) => ({
              ...st,
              source_origin: source.name
            }));
          }
          sourcesSuccessCount++;
          const sourceMs = Date.now() - sourceStart;
          HealthService.recordSource(source.name, true, items.length, sourceMs);
          LoggerService.info('SOURCE', `${source.name} | ok | ${items.length} estações | ${sourceMs}ms`);
          return items;
        } catch (err: any) {
          sourcesFailedCount++;
          HealthService.recordSource(source.name, false, 0, Date.now() - sourceStart, err?.message || String(err));
          LoggerService.warn(this.PREFIX, `Aviso ao consultar fonte ${source.name}: ${err.message}`);
          return [];
        }
      });

      const resultsNested = await Promise.all(fetchPromises);
      const rawPayloads: RawStationPayload[] = resultsNested.flat();

      // Frescor por estação: só registra e expõe no /health, não altera o que é gravado.
      // A niveldosrios carimba a hora da consulta (não informa a hora da medição), então fica de fora.
      HealthService.setStationFreshness(rawPayloads.filter((p) => !String(p.source_origin || '').includes('guerreiros')));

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
          if (preferredSource && !sourceOrigin.includes(preferredSource)) continue;

          const targetCity = citiesBySlugMap.get(matchResult.city.slug) || matchResult.city;
          const cityId = targetCity.id;

          if (!isValidUuid(cityId)) continue;

          const matchedStation = stationsByCityIdMap.get(cityId);
          if (!matchedStation || !isValidUuid(matchedStation.id)) continue;

          const stationId = matchedStation.id;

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
          if (currentLevel >= th.flood) statusLevel = 'inundacao';
          else if (currentLevel >= th.alert) statusLevel = 'alerta';
          else if (currentLevel >= th.attention) statusLevel = 'atencao';

          const previousLevel = typeof targetCity.current_level === 'number' && !isNaN(targetCity.current_level) ? targetCity.current_level : null;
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
