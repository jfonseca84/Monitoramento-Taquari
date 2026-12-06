import React, { useEffect, useRef, useState } from 'react';
import { fetchWeatherBundle } from '../lib/supabase';
import { fetchHeadwaterRain } from '../data/headwaterRainData';
import { estadoRegua, geometriaRegua, passoNivel } from '../lib/regua';

// TESTE DE DESIGN: fundo de água animado na Início. Só liga com ?agua=1 no endereço.
// Lido uma vez ao carregar o módulo, porque o site reescreve o endereço depois.
// Design novo da Início (água, régua, peixes): agora é o padrão. Para ver o antigo: ?agua=0
export const AGUA_ON = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('agua') !== '0';
// Ferramentas de teste (controle do nível, ?nivel=): só com ?agua=1 ou ?teste=1 no endereço; o visitante comum não vê
export const TESTE_ON = typeof window !== 'undefined' && (() => { const q = new URLSearchParams(window.location.search); return q.get('agua') === '1' || q.get('teste') === '1'; })();

// Para testar os visuais sem depender do tempo real: &tempo=chuva, &tempo=nublado (foto nublada, sem chuva caindo) ou &tempo=sol
const TEMPO_FORCADO = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('tempo') : null;

// Chuva caindo na tela: quando um PLUVIÔMETRO (chuva medida) registra qualquer chuva na última hora (a partir de 0,1 mm, o menor passo do aparelho).
// Era 1 mm/h, mas o site demorava a mostrar chuva que já estava caindo (decisão do João em 07/12/2026).
export const CHUVA_MINIMA_MM_H = 0.1;
// Pluviômetros a até esta distância da cidade valem para ela (a maioria das cidades não tem pluviômetro próprio).
const RAIO_PLUVIOMETRO_KM = 60;
const km = (a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) => {
  const r = Math.PI / 180, dLa = (b.latitude - a.latitude) * r, dLo = (b.longitude - a.longitude) * r;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(a.latitude * r) * Math.cos(b.latitude * r) * Math.sin(dLo / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};

export interface TempoAgora {
  /** Visual de tempo fechado: foto nublada (a previsão ou o modelo indicam chuva, ou o pluviômetro mede) */
  chove: boolean;
  /** Chuva caindo de verdade: pluviômetro medindo CHUVA_MINIMA_MM_H ou mais na última hora */
  caindo: boolean;
}

// Cache do tempo (sol/chuva) de cada cidade. O servidor atualiza o clima a cada 15 minutos (:00, :15, :30, :45), então a resposta vale
// até a próxima rodada (+2 min para ela terminar): não se consulta de novo antes disso. Fica também no navegador (localStorage),
// então voltar à página ou trocar de cidade dentro desse prazo não faz nenhuma consulta e a cidade abre já no estado certo, sem piscar.
interface TempoEntrada { t: TempoAgora; ate: number }
const CHAVE_TEMPO = 'tempoCidades.v2'; // v2: regra nova (chuva caindo a partir de 0,1 mm/h); o cache da regra antiga não vale
const TEMPO_CACHE = new Map<string, TempoEntrada>();
try {
  const salvo = typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem(CHAVE_TEMPO) || '{}') : {};
  for (const [id, e] of Object.entries(salvo as Record<string, TempoEntrada>)) if (e && typeof e.ate === 'number' && e.t) TEMPO_CACHE.set(id, e);
} catch { /* sem cache salvo */ }
/** Próxima rodada do clima no servidor (a cada 15 min) mais 2 minutos de folga */
const ateProximaRodada = (agora = Date.now()) => {
  const q = 15 * 60_000, folga = 2 * 60_000;
  let ate = Math.floor(agora / q) * q + folga;
  if (ate <= agora) ate += q;
  return ate;
};
const tempoValido = (id: string) => { const e = TEMPO_CACHE.get(id); return e && e.ate > Date.now() ? e : null; };
const guardarTempo = (id: string, t: TempoAgora) => {
  TEMPO_CACHE.set(id, { t, ate: ateProximaRodada() });
  try { localStorage.setItem(CHAVE_TEMPO, JSON.stringify(Object.fromEntries(TEMPO_CACHE))); } catch { /* sem espaço */ }
};

// Forqueta usa o mesmo tempo (clima e pluviômetro) de Lajeado: a mesma régua de chuva, a pedido do João
const TEMPO_COMO: Record<string, { id: string; latitude: number; longitude: number }> = {
  forqueta: { id: 'lajeado', latitude: -29.4669, longitude: -51.9614 },
};
const origemTempo = <T extends { latitude: number; longitude: number } | undefined>(id: string, coord: T): { id: string; coord: T | { latitude: number; longitude: number } } => {
  const o = TEMPO_COMO[id];
  return o ? { id: o.id, coord: { latitude: o.latitude, longitude: o.longitude } } : { id, coord };
};

type Pluv = Awaited<ReturnType<typeof fetchHeadwaterRain>>;
async function calcularTempo(cityId: string, coord: { latitude: number; longitude: number } | undefined, pluvPronto?: Pluv): Promise<TempoAgora> {
  const [b, pluv] = await Promise.all([fetchWeatherBundle(cityId), pluvPronto ?? fetchHeadwaterRain()]);
  const lat = coord?.latitude, lon = coord?.longitude;
  const agora = Date.now();
  const recente = (iso?: string | null) => !!iso && agora - new Date(iso).getTime() < 3 * 3_600_000;
  // 1) a própria estação, se a leitura dela é medida (fonte ana ou dcrs)
  const r = b?.reading;
  const propriaMedida = !!r && /\+(ana|dcrs)/.test(r.source ?? '') && recente(r.recorded_at);
  let medida: number | null = propriaMedida ? (r!.rain_1h_mm ?? 0) : null;
  // 2) senão, o pluviômetro medido mais perto, dentro do raio
  if (medida === null && lat !== undefined && lon !== undefined) {
    let melhor: { d: number; mm: number } | null = null;
    for (const s of pluv) {
      if (!s.measured || !recente(s.recordedAt) || typeof s.rain1h !== 'number') continue;
      const d = km({ latitude: lat, longitude: lon }, s);
      if (d <= RAIO_PLUVIOMETRO_KM && (!melhor || d < melhor.d)) melhor = { d, mm: s.rain1h };
    }
    if (melhor) medida = melhor.mm;
  }
  const caindo = medida !== null && medida >= CHUVA_MINIMA_MM_H;
  // Modelo e previsão (como antes): só deixam o tempo fechado, sem chuva caindo
  let fechado = false;
  if (b) {
    const lido = !!r && recente(r.recorded_at) && ((r.precipitation_mm ?? 0) >= 0.1 || (r.rain_1h_mm ?? 0) >= 0.3);
    const previsto = (b.forecast ?? []).some((f) => {
      const idade = agora - new Date(f.forecast_for).getTime();
      return idade >= 0 && idade < 3_600_000 && (f.precipitation_mm ?? 0) >= 0.3;
    });
    fechado = lido || previsto;
  }
  const t = { chove: caindo || fechado, caindo };
  guardarTempo(cityId, t);
  return t;
}

/** Calcula antes o tempo das cidades da fita, para a que for escolhida abrir já no estado certo */
export function preaquecerTempo(cidades: { id: string; latitude: number; longitude: number }[]) {
  if (TEMPO_FORCADO) return;
  const origens = new Map<string, { latitude: number; longitude: number }>();
  for (const c of cidades) { const o = origemTempo(c.id, { latitude: c.latitude, longitude: c.longitude }); if (!tempoValido(o.id)) origens.set(o.id, o.coord); }
  if (!origens.size) return;
  fetchHeadwaterRain().then((pluv) => Promise.all([...origens].map(([id, coord]) => calcularTempo(id, coord, pluv).catch(() => undefined)))).catch(() => undefined);
}

// Está chovendo agora na cidade? Só o pluviômetro (chuva medida, ANA ou Defesa Civil) faz a chuva cair: a própria estação, se for medida,
// ou o pluviômetro medido mais perto (até 60 km). Previsão e modelo que indicam chuva sem o pluviômetro confirmar deixam só a foto nublada.
// Sem dado, considera sem chuva.
export function useChuvaAgora(cidade?: string, coordCidade?: { latitude: number; longitude: number }): TempoAgora {
  const orig = cidade ? origemTempo(cidade, coordCidade) : { id: undefined, coord: coordCidade };
  const cityId = orig.id, coord = orig.coord;
  const [t, setT] = useState<TempoAgora>({ chove: false, caindo: false });
  const lat = coord?.latitude, lon = coord?.longitude;
  useEffect(() => {
    if (!cityId || TEMPO_FORCADO) return;
    let vivo = true;
    let timer: number | undefined;
    const c = lat !== undefined && lon !== undefined ? { latitude: lat, longitude: lon } : undefined;
    // Só consulta quando o cache da cidade venceu; depois espera até a próxima rodada do servidor (nada de consulta de 5 em 5 minutos)
    const ciclo = async () => {
      if (!tempoValido(cityId)) {
        try { const novo = await calcularTempo(cityId, c); if (vivo) setT(novo); } catch { /* mantém o último */ }
      }
      if (!vivo) return;
      const ate = TEMPO_CACHE.get(cityId)?.ate ?? 0;
      timer = window.setTimeout(ciclo, Math.max(30_000, ate - Date.now()));
    };
    ciclo();
    return () => { vivo = false; window.clearTimeout(timer); };
  }, [cityId, lat, lon]);
  if (TEMPO_FORCADO) return { chove: TEMPO_FORCADO === 'chuva' || TEMPO_FORCADO === 'nublado', caindo: TEMPO_FORCADO === 'chuva' };
  // Cidade com cache: usa na hora. Cidade nova sem cache: mantém o estado anterior até chegar o dado (nunca volta para "sol" por um instante)
  return (cityId && TEMPO_CACHE.get(cityId)?.t) || t;
}

// Fotos em teste no topo (&foto=lajeado | porsol | forqueta | estrela | ponte). topo/ancora: trecho da foto que fica acima da água.
// pe: onde começa o rio na própria foto (pé da ponte). linha: altura da água animada na tela (padrão 0,60)
// funil: geometria do rio na foto [margem esquerda, onde o rio some ao fundo, margem direita, x do fundo], em fração da altura/largura da foto
// Quanto a foto da cidade sobe na tela (fração da altura). Era 0,042 e a cidade ficou alta demais: a marca de 19 m tem que ficar um pouco acima da calçada.
const SOBE = 0.010;
const SOBE_FORQUETA = 0.04; // quanto a foto do Forqueta sobe na tela (mesma quantidade em topo, ancora e pe)
const SOBE_SOL = 0.095; // quanto a foto de sol do Lajeado sobe na tela (fração da altura da foto)
const FOTOS: Record<string, { src: string; topo: number; ancora: number; pe?: number; linha?: number; cobre?: boolean; chuva?: string; funil?: [number, number, number, number] }> = {
  // Foto sem zoom, só deslocada para cima: a cota de inundação (19 m) na régua cai no barranco da foto. Para subir ou descer a foto, mude SOBE (mesma quantidade em topo, ancora, pe e nos três primeiros valores do funil).
  lajeadohd: { src: '/images/hero-lajeado-por-do-sol-hd.webp', chuva: '/images/hero-lajeado-chuva-hd.webp', topo: 0.0 + SOBE, ancora: 0.7387 + SOBE, pe: 0.4378 + SOBE, linha: 0.74, funil: [0.4359 + SOBE, 0.4311 + SOBE, 0.4525 + SOBE, 0.45] },
  forquetahd: { src: '/images/hero-forqueta-por-do-sol-hd.webp', chuva: '/images/hero-forqueta-chuva-hd.webp', topo: 0.0 + SOBE_FORQUETA, ancora: 0.72 + SOBE_FORQUETA, pe: 0.575 + SOBE_FORQUETA, linha: 0.74, funil: [0.566 + SOBE_FORQUETA, 0.520 + SOBE_FORQUETA, 0.566 + SOBE_FORQUETA, 0.60] },
  // Foto de sol do Lajeado (silos à esquerda, pôr do sol no meio): a chuva continua usando a lajeadohd
  // Para subir ou descer a foto, mude SOBE_SOL (a mesma quantidade em topo, ancora, pe e nos três primeiros valores do funil).
  lajeadosol: { src: '/images/hero-lajeado-sol-ocaso.webp', topo: 0.0 + SOBE_SOL, ancora: 0.74 + SOBE_SOL, pe: 0.50 + SOBE_SOL, linha: 0.74, cobre: true, funil: [0.4981, 0.4933, 0.5147, 0.45] }, // funil na mesma relação com o pé do rio (pe) que o da lajeadohd
  lajeado: { src: '/images/hero-lajeado-por-do-sol.webp', topo: 0.0, ancora: 0.80, pe: 0.59, linha: 0.74, funil: [0.592, 0.571, 0.614, 0.47] },
  porsol: { src: '/images/hero-ponte-por-do-sol.webp', topo: 0.0, ancora: 0.764, pe: 0.569, linha: 0.74 },
  forqueta: { src: '/images/hero-forqueta.jpg', topo: 0.15, ancora: 0.75 },
  estrela: { src: '/images/hero-estrela.jpg', topo: 0.08, ancora: 0.76 },
  ponte: { src: '/images/hero-ponte-taquari.jpg', topo: 0.10, ancora: 0.72 },
};
// Foto de fundo de cada estação (slug). Sem foto própria, vale a de Lajeado. ?foto= no endereço força uma delas.
const FOTO_POR_SLUG: Record<string, string> = { forqueta: 'forquetahd' };
// A foto nova de sol vale só para o Lajeado; as outras estações e a chuva seguem com a lajeadohd (que tem a foto de chuva, em outro enquadramento).
export const fotoDaEstacao = (slug?: string, chove = false) =>
  FOTOS[(typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('foto')) || ''] ?? FOTOS[FOTO_POR_SLUG[slug ?? ''] ?? (!chove && slug === 'lajeado' ? 'lajeadosol' : 'lajeadohd')];

const VERT = 'attribute vec2 a; void main(){ gl_Position = vec4(a, 0.0, 1.0); }';

// y cresce para baixo, em "alturas de tela"; "d" é o quanto a pessoa já rolou.
const FRAG = `
precision highp float;
uniform vec2 res;
uniform float cobre; // 1 = foto sem esticar: sem ampliar quando cabe e, se a janela for mais larga, ampliada por igual (altura e largura) só até cobrir a largura
uniform float t;
uniform float d;
uniform float chuva; // 0 = tempo seco, 1 = chovendo (foto fechada e fria)
uniform float caindo; // 1 = chuva caindo de verdade (pingos e anéis na água); 0 = tempo fechado sem chuva caindo
uniform vec4 funil; // ondas em funil rio adentro: margem esq., fundo do rio, margem dir., x do fundo (0 = desligado)
uniform float fimChuva; // altura da tela onde a chuva acaba (atrás dos cards das cidades)
uniform sampler2D foto; // foto da cidade no lugar do céu
uniform float temFoto;
uniform sampler2D fotoChuva; // foto do mesmo lugar em dia de chuva (opcional)
uniform float temFotoChuva;
vec3 amostra(vec2 q) {
  vec3 a = texture2D(foto, q).rgb;
  if (temFotoChuva > 0.5 && chuva > 0.0) a = mix(a, texture2D(fotoChuva, q).rgb, chuva);
  return a;
}
uniform float aF; // largura / altura da foto
uniform float ancora; // parte da foto (0 = topo) que encontra a linha d'água
uniform float topo; // parte da foto que aparece no alto da tela
uniform float pe; // parte da foto onde começa o rio dela (pé da ponte)

uniform float LINHA; // altura da linha d'água na tela

float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p){ return 0.55 * noise(p) + 0.3 * noise(p * 2.1) + 0.15 * noise(p * 4.3); }

// Pontos de luz (desfocados no céu, minúsculos na água)
float dots(vec2 p, float scale, float radius, float soft, float chance){
  vec2 g = p * scale, id = floor(g), f = fract(g) - 0.5;
  float h = hash(id);
  vec2 off = (vec2(hash(id + 3.1), hash(id + 7.7)) - 0.5) * 0.5;
  off += 0.08 * vec2(sin(t * 0.7 + h * 6.28), cos(t * 0.5 + h * 12.0));
  float r = radius * (0.5 + hash(id + 1.3));
  float twinkle = 0.55 + 0.45 * sin(t * (0.8 + h * 1.6) + h * 20.0);
  return step(1.0 - chance, h) * smoothstep(r, r * (1.0 - soft), length(f - off)) * twinkle;
}

// Riscos de chuva caindo, levemente inclinados
float pingos(vec2 p, float colunas, float vel, float chance){
  vec2 g = vec2((p.x + p.y * 0.12) * colunas, p.y * colunas * 0.09);
  float col = floor(g.x);
  g.y -= t * vel + hash(vec2(col, 1.0)) * 17.0;
  vec2 id = vec2(col, floor(g.y)), f = fract(g);
  float fino = smoothstep(0.85 * colunas / res.y, 0.0, abs(f.x - 0.2 - 0.6 * hash(id + 2.0))); // espessura fixa em pixels, fina em qualquer tela
  float risco = smoothstep(0.0, 0.55, f.y) * smoothstep(0.75, 0.62, f.y);
  return step(1.0 - chance, hash(id)) * fino * risco;
}

// Anéis que as gotas abrem na superfície
float aneis(vec2 w){
  float s = 0.0;
  for (int i = 0; i < 2; i++) {
    vec2 g = w + float(i) * vec2(0.43, 0.71);
    vec2 id = floor(g);
    float h = hash(id + float(i) * 9.0);
    float fase = fract(t * (0.8 + h * 0.5) + h * 7.0);
    vec2 c = vec2(0.5) + (vec2(hash(id + 4.0), hash(id + 8.0)) - 0.5) * 0.4;
    float dist = length(fract(g) - c);
    s += smoothstep(0.045, 0.0, abs(dist - fase * 0.34)) * (1.0 - fase) * step(0.35, h);
  }
  return s;
}

void main(){
  vec2 p = vec2(gl_FragCoord.x, res.y - gl_FragCoord.y) / res.y;
  float aspect = res.x / res.y;
  float y = p.y + d;

  float wave = 0.006 * sin(p.x * 6.0 + t * 1.1) + 0.004 * sin(p.x * 13.0 - t * 1.6)
             + 0.010 * (fbm(vec2(p.x * 4.0 - t * 0.25, t * 0.35)) - 0.5);
  float line = LINHA + wave;
  float sun = exp(-length(vec2((p.x - aspect * 0.72) * 0.9, (y - 0.04) * 2.0)) * 2.6);

  // Céu de reserva enquanto a foto não carrega
  vec3 col = mix(vec3(0.075, 0.150, 0.290), vec3(0.300, 0.420, 0.560), smoothstep(0.0, LINHA, y));

  // A foto cobre do topo até a linha d'água; o rio da própria foto vira o rio animado
  // O trecho da foto entre "topo" e "ancora" fica inteiro acima da água (assim o assunto não submerge)
  float ph = LINHA / (ancora - topo);
  if (cobre > 0.5) ph *= max(1.0, aspect / (ph * aF)); // zoom uniforme, só o necessário para cobrir a largura
  float pw = cobre > 0.5 ? ph * aF : max(ph * aF * 1.12, min(aspect, ph * aF * 1.32));
  float margem = (pe - topo) * ph; // na tela, onde o rio da foto começa
  float perto = smoothstep(min(max(margem, line - 0.04), line - 0.004), line, y); // o limite de baixo nunca passa da linha (com a água alta, perto do horizonte da foto) // só ondula rente à água; o resto da foto fica parado
  vec2 onda = vec2(
    fbm(vec2(p.x * 9.0 + t * 0.30, y * 38.0 - t * 0.9)) - 0.5,
    fbm(vec2(p.x * 7.0 - t * 0.25, y * 46.0 + t * 0.7)) - 0.5
  );
  vec2 uv = vec2((p.x - (aspect - pw) * 0.5) / pw, topo + y / ph);
  uv += onda * vec2(0.018, 0.012) * perto * perto;
  // Funil de ondas rio adentro (só na foto de Lajeado): largo junto à linha, afinando no centro; as margens ficam paradas
  float funilLuz = 0.0;
  float longe = (funil.y - topo) * ph; // na tela, onde o rio some ao fundo
  if (funil.y > 0.0 && y > longe && y < line) {
    float cx = (aspect - pw) * 0.5 + (funil.w + 0.05 * chuva) * pw; // na chuva, o centro do funil vai um pouco mais para o meio da imagem
    float u = clamp((line - y) / (line - longe), 0.0, 1.0); // 0 na linha, 1 no fundo
    float meia = mix(aspect * (0.66 + 0.14 * chuva), 0.03, pow(u, 0.55 + 0.45 * chuva)); // na chuva: triângulo, pega as laterais perto da linha e vai afinando reto até o ponto no horizonte
    float cone = 1.0 - smoothstep(meia * (0.45 + 0.35 * chuva), meia, abs(p.x - cx));
    float beira = uv.x < funil.w ? mix(funil.x, funil.y, uv.x / funil.w) : mix(funil.y + 0.001, funil.z, clamp((uv.x - funil.w - 0.08) / (0.92 - funil.w), 0.0, 1.0));
    float lados = 0.40 * (1.0 - 0.45 * chuva) * (1.0 - smoothstep(0.45 - 0.20 * chuva, 0.95 - 0.30 * chuva, u)); // as laterais também se mexem, subindo até perto das margens
    float agem = smoothstep(beira + 0.001, beira + 0.013, uv.y); // só onde é água
    float agua = max(cone * (0.55 + 0.25 * chuva), lados) * agem; // centro mais suave: uma marolinha indo para o fundo
    float k = 1.0 / (y - longe + 0.085); // perspectiva: ondas menores quanto mais longe
    float o = noise(vec2((p.x - cx) * k * 3.2, k * 3.4 - t * 1.3)) - 0.5; // sobem em direção ao fundo
    uv += vec2(0.0045, 0.009) * (1.0 + 0.5 * chuva) * o * agua * (1.0 - (0.75 - 0.40 * chuva) * u); // ondas baixas, calmas e mais fracas ao longe
    // Lado esquerdo: mais água na foto, então mais ondas na frente (perto da linha); o lado direito fica como está
    float esq = 1.0 - smoothstep(cx - 0.05, cx + 0.12, p.x);
    float frente = 1.0 - smoothstep(0.0, 0.85, u);
    float oe = noise(vec2((p.x - cx) * k * 2.4 + 3.7, k * 3.0 - t * 1.1)) - 0.5;
    uv += vec2(0.006, 0.012) * (1.0 + 0.7 * chuva) * oe * esq * frente * agem;
    // Na chuva: o canto esquerdo da foto é mais alto (mais água ali); um pouco mais de onda para ficar parelho com o direito
    float canto = (1.0 - smoothstep(aspect * 0.10, aspect * 0.43, p.x)) * chuva; // vai até a frente dos silos
    float oc = noise(vec2(p.x * k * 2.0 + 9.1, k * 3.0 - t * 1.0)) - 0.5;
    uv += vec2(0.006, 0.012) * oc * canto * agem * (1.0 - 0.5 * u);
    funilLuz = (o * agua * (1.0 - 0.5 * u) * 0.55 + oe * esq * frente * agem * (0.35 + 0.25 * chuva) + oc * canto * agem * 0.4) * 0.8;
  }
  // Onde a foto não alcança as laterais, ela se desfaz no fundo (branco no tempo seco)
  float lado = pw < aspect - 0.002 ? smoothstep(0.0, 0.07, uv.x) * (1.0 - smoothstep(0.93, 1.0, uv.x)) : 1.0;
  vec3 fundo = mix(vec3(0.800, 0.860, 0.930), vec3(0.300, 0.380, 0.480), chuva);
  if (temFoto > 0.5) col = mix(fundo, amostra(clamp(uv, 0.001, 0.999)), lado);
  col += mix(vec3(1.0, 0.86, 0.58), vec3(0.62, 0.74, 0.92), chuva) * funilLuz * (0.32 + 0.30 * chuva); // brilho nas cristas, para o movimento aparecer (na chuva, mais frio e um pouco mais forte para aparecer na foto escura)

  // Tempo seco: cores um pouco mais vivas
  vec3 viva = mix(vec3(dot(col, vec3(0.30, 0.59, 0.11))), col, 1.22);
  col = mix(col, clamp((viva - 0.5) * 1.06 + 0.515, 0.0, 1.0), 1.0 - chuva);

  // Com chuva a foto fica fria e escura
  float cinza = dot(col, vec3(0.30, 0.59, 0.11));
  col = mix(col, vec3(cinza) * vec3(0.55, 0.68, 0.88), 0.72 * chuva * (1.0 - 0.65 * temFotoChuva));
  col *= 1.0 - 0.18 * chuva * (1.0 - 0.7 * temFotoChuva);

  // Tempo seco: claridade suave no alto e só atrás dos textos, sem lavar a foto
  float branco = mix(0.90, 0.04, smoothstep(0.02, 0.34, y));
  vec2 dt = (vec2(p.x, y) - vec2(0.40, 0.31)) / vec2(0.56, 0.18); // atrás do título, à esquerda
  branco = max(branco, 0.70 * exp(-dot(dt, dt)));
  branco = max(branco, 0.64 * smoothstep(aspect * 0.56, aspect * 0.96, p.x)); // lateral direita mais clara: é onde ficam o nível e as cotas
  if (aspect < 1.0) branco = mix(0.94, 0.20, smoothstep(0.03, LINHA - 0.16, y)); // no celular o texto ocupa a largura toda
  branco *= 1.0 - smoothstep(margem, margem + 0.07, y); // no rio da foto sai o branco, para ler as cotas
  col = mix(col, vec3(0.985, 0.992, 1.0), branco * (1.0 - chuva) * step(y, line + 0.05));
  col *= 1.0 - 0.22 * smoothstep(margem, margem + 0.07, y) * (1.0 - smoothstep(line - 0.07, line, y)) * (1.0 - chuva) * step(y, line); // o escurecimento some perto da linha, como na chuva: sem faixa escura

  // Chuva: véu azul-escuro para ler o branco sobre a foto
  float veu = 0.30 * smoothstep(0.42, 0.0, y) + 0.20;
  col = mix(col, vec3(0.015, 0.055, 0.130), veu * chuva * step(y, line + 0.05));

  // Reflexos na superfície e anéis da chuva
  float brilho = pow(noise(vec2(p.x * 150.0, y * 330.0 + t * 1.5)), 8.0) * perto;
  col += vec3(1.0, 0.78, 0.50) * brilho * (1.0 - chuva) * (0.5 + 1.6 * exp(-abs(p.x - aspect * 0.80) * 5.0));
  if (chuva > 0.0 && y < line) {
    float v = clamp((line - y) / clamp(line - margem, 0.02, 0.09), 0.0, 1.0);
    float k = 1.0 / (0.22 + v);
    col += vec3(0.45, 0.60, 0.78) * aneis(vec2((p.x - aspect * 0.5) * k * 7.0, k * 5.5)) * (1.0 - v) * chuva * caindo;
  }

  // Dentro d'água: azul claro em cima, azul forte no fundo
  if (y > line) {
    float u = y - line;
    vec3 water = mix(vec3(0.185, 0.470, 0.760), vec3(0.075, 0.300, 0.610), smoothstep(0.0, 0.50, u));
    water = mix(water, vec3(0.035, 0.185, 0.475), smoothstep(0.40, 1.25, u));
    water = mix(water, vec3(0.012, 0.075, 0.250), smoothstep(1.15, 2.30, u));
    water *= mix(1.0, 0.66, chuva);
    float x = p.x - u * 0.22;
    float rays = smoothstep(0.45, 0.85, noise(vec2(x * 11.0 + t * 0.16, t * 0.12))) * 0.7
               + smoothstep(0.50, 0.90, noise(vec2(x * 27.0 - t * 0.22, t * 0.17))) * 0.4;
    water += vec3(0.18, 0.34, 0.45) * rays * exp(-u * 2.4) * smoothstep(0.0, 0.10, u) * 0.55 * (1.0 - chuva);
    col = water;
  }

  // Degradê entre a foto e a água: o rio da foto vai ficando azul até mergulhar
  float inicio = clamp(margem, line - 0.055, line - 0.018);
  inicio = mix(inicio, max(line - 0.085, min(margem, line - 0.018)), 1.0 - chuva); // tempo seco: o azul começa mais acima e o rio da foto desce suave até a água, como na chuva // o azul não sobe acima do pé da ponte
  float passa = smoothstep(inicio, line + 0.050, y);
  if (y > inicio && y < line + 0.050) {
    vec3 cima = col;
    vec2 reflexo = vec2(uv.x, ancora - (uv.y - ancora) * 0.6) + onda * 0.02; // foto espelhada logo abaixo da linha
    if (y > line) cima = temFoto > 0.5 ? mix(amostra(clamp(reflexo, 0.001, 0.999)) * 0.7, vec3(0.185, 0.470, 0.760), 0.78 * smoothstep(0.0, 0.03, y - line)) : col; // reflexo mais claro logo abaixo da linha: sem faixa escura
    vec3 baixo = mix(vec3(0.185, 0.470, 0.760), vec3(0.130, 0.385, 0.680), smoothstep(0.0, 0.09, y - line));
    baixo *= mix(1.0, 0.66, chuva);
    if (y <= line) baixo *= mix(1.0, 0.70, (1.0 - chuva) * smoothstep(margem - 0.03, margem + 0.02, y)); // tempo seco: o azul que desce sobre o rio da foto é mais fechado, sem formar brilho
    col = mix(cima, y > line ? col : baixo, passa);
  }

  // Linha d'água
  float edge = exp(-abs(y - line) * 260.0);
  col += vec3(0.55, 0.76, 0.95) * edge * (0.1 + 0.3 * noise(vec2(p.x * 40.0 - t, t))) * mix(1.0, 0.6, chuva);
  // Fio do nível (vai servir de régua), sem cor, efeito vidro: linha de luz com sombra fina logo abaixo
  float dpx = (y - line) * res.y; // distância em pixels (positiva abaixo da linha)
  col *= 1.0 - 0.07 * (1.0 - smoothstep(0.6, 3.2, abs(dpx - 2.8)));
  col = mix(col, vec3(1.0), (1.0 - smoothstep(0.3, 1.5, abs(dpx))) * 0.24);

  // Chuva caindo até atrás dos cards das cidades; dali para baixo não chove
  if (chuva > 0.0) {
    float c = pingos(p, 70.0, 5.5, 0.35) * 0.55 + pingos(p + 3.7, 120.0, 4.2, 0.30) * 0.35 + pingos(p + 9.1, 42.0, 7.0, 0.22) * 0.45;
    col += vec3(0.62, 0.74, 0.88) * c * 1.05 * chuva * caindo * (1.0 - smoothstep(fimChuva - 0.07, fimChuva, p.y));
  }

  col += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
  gl_FragColor = vec4(col, 1.0);
}`;

export const WaterBackground: React.FC<{ chove: boolean; caindo?: boolean; slug?: string }> = ({ chove, caindo = chove, slug }) => {
  const FOTO_CEU = fotoDaEstacao(slug, chove); // a foto muda trocando a estação: o App remonta o componente (key)
  const chuvaRef = useRef(chove);
  chuvaRef.current = chove;
  const caindoRef = useRef(caindo);
  caindoRef.current = caindo;
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const vidroRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const box = boxRef.current;
    const canvas = canvasRef.current;
    const scroller = box?.parentElement;
    if (!box || !canvas || !scroller) return;

    const gl = canvas.getContext('webgl', { antialias: false, alpha: false });
    if (!gl) return; // sem WebGL fica o degradê do CSS

    const shader = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s));
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(prog, 'a');
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);

    const uRes = gl.getUniformLocation(prog, 'res');
    const uT = gl.getUniformLocation(prog, 't');
    const uD = gl.getUniformLocation(prog, 'd');
    const uChuva = gl.getUniformLocation(prog, 'chuva');
    const uCaindo = gl.getUniformLocation(prog, 'caindo');
    const uFimChuva = gl.getUniformLocation(prog, 'fimChuva');
    const uLinha = gl.getUniformLocation(prog, 'LINHA');
    const uTemFoto = gl.getUniformLocation(prog, 'temFoto');

    // Foto de fundo (tamanho qualquer: sem mipmap e sem repetição)
    const textura = gl.createTexture();
    let temFoto = 0;
    let vivo = true;
    const img = new Image();
    img.onload = () => {
      if (!vivo) return;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, textura);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.uniform1f(gl.getUniformLocation(prog, 'aF'), img.naturalWidth / img.naturalHeight);
      temFoto = 1;
    };
    img.src = FOTO_CEU.src;
    // Foto de dia de chuva do mesmo lugar (mesma altura e enquadramento), na unidade de textura 1
    const texturaChuva = gl.createTexture();
    gl.uniform1i(gl.getUniformLocation(prog, 'fotoChuva'), 1);
    if (FOTO_CEU.chuva) {
      const imgC = new Image();
      imgC.onload = () => {
        if (!vivo) return;
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, texturaChuva);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, imgC);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.activeTexture(gl.TEXTURE0);
        gl.uniform1f(gl.getUniformLocation(prog, 'temFotoChuva'), 1);
      };
      imgC.src = FOTO_CEU.chuva;
    }
    const uAF = gl.getUniformLocation(prog, 'aF');
    const uAncora = gl.getUniformLocation(prog, 'ancora');
    gl.uniform1f(gl.getUniformLocation(prog, 'topo'), FOTO_CEU.topo);
    gl.uniform1f(gl.getUniformLocation(prog, 'pe'), FOTO_CEU.pe ?? FOTO_CEU.ancora - 0.05);
    gl.uniform1f(uAF, 1.5);
    gl.uniform1f(gl.getUniformLocation(prog, 'cobre'), FOTO_CEU.cobre ? 1 : 0);
    const fg = FOTO_CEU.funil ?? [0, 0, 0, 0];
    gl.uniform4f(gl.getUniformLocation(prog, 'funil'), fg[0], fg[1], fg[2], fg[3]);

    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let frame = 0;
    let depth = -1;

    // No computador quem rola é a coluna central; no celular é a página inteira
    const own = () => getComputedStyle(scroller).overflowY === 'auto';

    const draw = (now: number) => {
      const h = own() ? scroller.clientHeight : window.innerHeight;
      const w = scroller.clientWidth;
      if (!w || !h) return;
      // Com chuva desenha em resolução cheia, senão o pingo fino sai picotado
      const scale = Math.min(window.devicePixelRatio || 1, 1.5) * (chuvaRef.current ? 1 : 0.75);
      const pw = Math.round(w * scale);
      const ph = Math.round(h * scale);
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw;
        canvas.height = ph;
        canvas.style.height = `${h}px`;
        gl.viewport(0, 0, pw, ph);
      }
      const rolled = own() ? scroller.scrollTop : Math.max(0, -scroller.getBoundingClientRect().top);
      const target = (rolled / h) * 0.85;
      depth = depth < 0 || still ? target : depth + (target - depth) * 0.14; // descida suave
      estadoRegua.desce = depth * h; // a régua do nível sobe junto com a água
      gl.uniform2f(uRes, pw, ph);
      gl.uniform1f(uT, still ? 4 : now / 1000);
      gl.uniform1f(uD, depth);
      gl.uniform1f(uChuva, chuvaRef.current ? 1 : 0);
      gl.uniform1f(uCaindo, caindoRef.current ? 1 : 0);
      // A chuva se desfaz já atrás dos cards (o esmaecer de 0,07 começa no alto deles)
      const cards = chuvaRef.current ? scroller.querySelector('[data-testid="river-cards"] [aria-label="Cidades da bacia"]') : null;
      gl.uniform1f(uFimChuva, cards ? (cards.getBoundingClientRect().top - canvas.getBoundingClientRect().top) / h + 0.09 : 99);
      // No computador a linha d'água fica logo abaixo do título "Cotas de referência", em qualquer altura de tela
      let linha = FOTO_CEU.linha ?? 0.60;
      const titulo = FOTO_CEU.linha && own() && w >= 900 && window.innerWidth >= 1280
        ? scroller.querySelector('section[data-cotas]')?.firstElementChild : null;
      if (titulo) {
        const y = titulo.getBoundingClientRect().bottom - scroller.getBoundingClientRect().top + rolled + 8;
        linha = Math.min(0.76, Math.max(0.60, y / h));
      }
      // A água sobe e desce com o nível do rio, na mesma escala da régua (13 m normal, 19 m no barranco)
      if (FOTO_CEU.linha && own()) {
        const nivel = passoNivel();
        if (Number.isFinite(nivel)) linha = geometriaRegua(nivel, linha * h, h).linhaY / h;
      }
      gl.uniform1f(uLinha, linha);
      vidroRef.current?.style.setProperty('--linha-px', `${Math.max(0, (linha - depth) * h)}px`); // o vidro acaba na linha d'água
      // A foto não muda de tamanho quando a linha sobe ou desce
      gl.uniform1f(uAncora, FOTO_CEU.linha ? FOTO_CEU.topo + (FOTO_CEU.ancora - FOTO_CEU.topo) * linha / FOTO_CEU.linha : FOTO_CEU.ancora);
      gl.uniform1f(uTemFoto, temFoto);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    const loop = (now: number) => {
      draw(now);
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(frame);
      vivo = false;
      gl.deleteTexture(textura);
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
    };
  }, []);

  return (
    <div ref={boxRef} className="agua-fundo sticky top-0 h-0 z-0 pointer-events-none" aria-hidden>
      <canvas
        ref={canvasRef}
        className="absolute inset-x-0 top-0 block w-full h-screen"
        style={{ background: chove
          ? 'linear-gradient(180deg, #132a4a 0%, #4c6b8f 57%, #2b78c4 63%, #03133f 100%)'
          : 'linear-gradient(180deg, #ffffff 0%, #dbe9f7 57%, #378bd9 63%, #03133f 100%)' }}
      />
      <div ref={vidroRef} className="vidro-tela absolute inset-x-0 top-0" />
    </div>
  );
};
