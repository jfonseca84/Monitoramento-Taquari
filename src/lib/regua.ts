// Conta única da régua do nível (teste ?agua=1): a linha d'água do fundo e a régua usam a mesma escala.
// 13 m = rio normal (a linha fica 10 px acima da marca de 13), 19 m = cota de inundação, no barranco.
// Acima de 19 m a linha para de subir na tela e é a régua que desce, para os números de cima (até 34) aparecerem.

export const REGUA = {
  TOPO_PX: 30, // onde fica o alto da régua, a partir do alto da foto
  FOLGA: 10, // px: a marca do nível normal fica um pouquinho abaixo da linha d'água
  AGUA_DESCE: 6, // px: ajuste fino, desce só a linha d'água (a régua não mexe). Mais = água mais baixa em relação à régua
  COTA_FRACAO: 8 / 20, // altura do barranco na foto, da linha até o topo
};

// Escala da régua de cada rio: as cotas da própria estação (normal, atenção, alerta, inundação).
// O alto da régua é 34 m para todos os rios (no Lajeado: normal 13, inundação 19, topo 34).
export interface Escala { normal: number; attention: number; alert: number; flood: number; topo: number }
export const escalaDe = (t: { normal: number; attention: number; alert: number; flood: number } | null | undefined): Escala | null => {
  if (!t || ![t.normal, t.attention, t.alert, t.flood].every(Number.isFinite) || t.flood <= t.normal) return null;
  return { normal: t.normal, attention: t.attention, alert: t.alert, flood: t.flood, topo: Math.max(34, t.flood + 1) };
};
const ESCALA_PADRAO: Escala = { normal: 13, attention: 15, alert: 17, flood: 19, topo: 34 };

// Para simular um nível sem esperar o rio subir: ?agua=1&nivel=33.8
const lerTeste = () => {
  if (typeof window === 'undefined') return NaN;
  const q = new URLSearchParams(window.location.search);
  if (q.get('agua') !== '1' && q.get('teste') !== '1') return NaN; // só em teste: o visitante não muda o nível pelo endereço
  const v = q.get('nivel');
  return v == null ? NaN : Number(v.replace(',', '.'));
};
export const NIVEL_TESTE = lerTeste();

// Maior cheia registrada no Lajeado: 33,67 m em maio/2024 (série histórica consolidada do SGB/UFRGS; a ANA cita 33,66 m em 02/05/2024).
// Só entram aqui marcos com fonte conferida. As cheias de 1941 e set/2023 ficam de fora: as fontes divergem (29,5 a 29,9 m).
export interface MarcoHistorico { m: number; rotulo: string }
export const MARCOS_LAJEADO: MarcoHistorico[] = [{ m: 33.67, rotulo: 'Cheia de 2024' }];

// Estado compartilhado entre o fundo (que desenha a água) e a régua
export const estadoRegua = {
  alvo: NaN as number, // nível real do rio (m)
  suave: NaN as number, // nível que está sendo mostrado, que sobe e desce devagar
  escala: ESCALA_PADRAO as Escala | null, // escala do rio que está na tela (null: estação sem cotas, sem régua)
  teste: NaN as number, // nível de teste escolhido no controle da tela (?agua=1); NaN = usa o real
  marcos: [] as MarcoHistorico[], // cheias históricas do rio da tela (só com dado conferido), marcadas na régua e no controle da simulação
  desce: 0, // quanto a cena (foto + linha d'água) já subiu na tela com a rolagem, em px; a régua sobe junto
};

export function definirNivel(nivel: number | undefined, escala?: Escala | null) {
  const nova = escala === undefined ? ESCALA_PADRAO : escala;
  const antiga = estadoRegua.escala;
  if ((nova?.normal) !== (antiga?.normal) || (nova?.flood) !== (antiga?.flood)) estadoRegua.suave = NaN; // trocou de rio: a água não "caminha" da escala antiga
  estadoRegua.escala = nova;
  if (!estadoRegua.escala) { estadoRegua.alvo = NaN; return; }
  estadoRegua.alvo = Number.isFinite(estadoRegua.teste) ? estadoRegua.teste : Number.isFinite(NIVEL_TESTE) && NIVEL_TESTE > 0 ? NIVEL_TESTE : (typeof nivel === 'number' && nivel > 0 ? nivel : NaN);
}

// Chamar uma vez por quadro: aproxima o nível mostrado do nível real (a água sobe suavemente)
export function passoNivel() {
  const a = estadoRegua.alvo;
  if (!Number.isFinite(a)) { estadoRegua.suave = NaN; return NaN; }
  if (!Number.isFinite(estadoRegua.suave)) estadoRegua.suave = a;
  else estadoRegua.suave += (a - estadoRegua.suave) * 0.08;
  return estadoRegua.suave;
}

export interface GeometriaRegua {
  linhaY: number; // altura da linha d'água na tela (px, do alto da foto)
  y13: number; // altura da marca de 13 m com o rio em repouso (limite de baixo da régua)
  pxPorMetro: number;
  y: (m: number) => number; // altura da marca de m metros, com a régua já deslocada
  fundo: number; // limite de baixo da régua: y13 e, com o rio abaixo do normal, um pouco mais abaixo (até o metro inteiro que contém o nível)
  nivelFundo: number; // metro inteiro de onde a régua começa (o normal, ou o metro inteiro abaixo do nível quando o rio está abaixo do normal)
}

// base0: altura (px) da linha d'água com o rio normal (13 m); h: altura da foto/tela.
// A régua é FIXA do nível normal até o alto da foto (28 m no Lajeado): a cota de inundação (19 m) fica sempre no barranco,
// que é onde o rio sai do leito, e a linha d'água sobe até a marca do nível atual.
// Passou do alto (28 m), a linha d'água para de subir e é a régua que desce, marcando o nível de verdade (31, 32...).
export function geometriaRegua(nivel: number | undefined, base0: number, h: number): GeometriaRegua {
  const { TOPO_PX, FOLGA, COTA_FRACAO, AGUA_DESCE } = REGUA;
  const E = estadoRegua.escala ?? ESCALA_PADRAO;
  const BASE_M = E.normal, COTA_M = E.flood;
  const y13 = base0 + FOLGA;
  const pxPorMetro = ((y13 - TOPO_PX) * COTA_FRACAO) / (COTA_M - BASE_M);
  const ALTO_M = BASE_M + (COTA_M - BASE_M) / COTA_FRACAO; // nível que fica no alto da foto (28 m no Lajeado)
  const n = typeof nivel === 'number' && Number.isFinite(nivel) ? nivel : BASE_M;
  const nr = Math.max(Math.min(n, E.topo), BASE_M);
  // Abaixo do normal a linha d'água fica parada na posição de repouso e é a régua que sobe, para o nível sempre aparecer (antes a linha
  // descia e ia parar atrás dos cards). Acima do normal nada mudou: a linha sobe até o alto da foto e depois é a régua que desce.
  const linhaY = AGUA_DESCE + (n >= BASE_M ? base0 - (Math.min(n, ALTO_M) - BASE_M) * pxPorMetro : base0);
  const sobe = n < BASE_M ? (BASE_M - Math.max(0, n)) * pxPorMetro : 0; // quanto a régua sobe para o nível ficar na linha
  const desce = Math.max(0, nr - ALTO_M) * pxPorMetro - sobe; // acima do alto a régua desce; abaixo do normal ela sobe
  const nivelFundo = n < BASE_M ? Math.floor(Math.max(0, n)) : BASE_M; // a régua começa no metro inteiro que contém o nível
  const fundo = y13 + (n < BASE_M ? (Math.max(0, n) - nivelFundo) * pxPorMetro : 0);
  return { linhaY, y13, pxPorMetro, y: (m: number) => y13 - (m - BASE_M) * pxPorMetro + desce, fundo, nivelFundo };
}
