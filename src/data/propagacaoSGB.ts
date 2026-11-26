// Tempos de viagem da onda de cheia entre estações da bacia Taquari-Antas, publicados pelo SGB/CPRM.
// Fonte: CPRM/SGB, "Relatório Sistema de Alerta da Bacia do Rio do Taquari" (Porto Alegre, março/2014),
// Tabela 5.9 e seção 5.6 — calibrado com cheias de 2003 a 2013. São valores de REFERÊNCIA (o próprio relatório
// diz que a onda de cheia anda cerca do dobro da velocidade medida em vazões normais): o Centro de Análises
// compara estes valores com o atraso que aparece nos nossos dados guardados.
//
// `from`/`to` são slugs de cidades/estações do site, ou o código da barragem (CERAN) com prefixo "dam:".
// Roca Sales não tem atraso publicado pelo SGB e por isso não entra nesta cadeia.
// Lajeado usa a régua de Estrela (ANA 86879300): "chegar em Lajeado" = "chegar em Estrela".

export interface PropagationReach {
  from: string;
  to: string;
  /** Tempo de viagem adotado pelo SGB, em horas (0 = "desprezível") */
  lagHours: number;
  distanceKm: number | null;
  note?: string;
}

export const SGB_PROPAGATION_SOURCE =
  'CPRM/SGB, Relatório Sistema de Alerta da Bacia do Rio do Taquari (2014), Tabela 5.9 e seção 5.6';

export const PROPAGATION_REACHES: PropagationReach[] = [
  { from: 'dam:UHQJ', to: 'linhajosejulio', lagHours: 2, distanceKm: 15, note: 'Defluência da usina 14 de Julho chega a Linha José Júlio 2 h depois' },
  { from: 'linhajosejulio', to: 'mucum', lagHours: 4, distanceKm: 41.5 },
  { from: 'passocarreiro', to: 'mucum', lagHours: 18, distanceKm: 48, note: 'Rio Carreiro: resposta lenta' },
  { from: 'mucum', to: 'encantado', lagHours: 0, distanceKm: 13, note: 'Tempo "desprezível" segundo o SGB' },
  { from: 'encantado', to: 'lajeado', lagHours: 6, distanceKm: 46, note: 'Lajeado = régua de Estrela (ANA 86879300)' },
  { from: 'lajeado', to: 'bomretirodosul', lagHours: 2, distanceKm: 22 },
  { from: 'bomretirodosul', to: 'portomariante', lagHours: 3, distanceKm: 12 },
  { from: 'portomariante', to: 'taquari', lagHours: 12, distanceKm: 21, note: 'Trecho com remanso' },
  // Rio Guaporé: estação Santa Lúcia (86580000), não tem página no site; serve de referência para Linha Colombo
  { from: 'santalucia', to: 'encantado', lagHours: 3, distanceKm: 19, note: 'Rio Guaporé (Santa Lúcia, ANA 86580000)' },
];

/**
 * Estações do site que o SGB não tem na Tabela 5.9 (Santa Tereza só foi instalada em out/2022).
 * O tempo delas não é publicado; mostramos o INTERVALO que os tempos publicados permitem afirmar:
 *  - `between`: fica no mesmo rio entre duas estações com tempo publicado (a de cima e a de baixo);
 *  - `above`: fica rio acima de uma estação com tempo publicado (então leva pelo menos aquele tempo).
 */
export const UNPUBLISHED_POSITION: Record<string, { between?: [string, string]; above?: string; basis: string }> = {
  santatereza: { between: ['linhajosejulio', 'mucum'], basis: 'fica entre Linha José Júlio e Muçum, no mesmo rio' },
  rocasales: { between: ['encantado', 'lajeado'], basis: 'fica entre Encantado e Lajeado, no mesmo rio' },
  linhacolombo: { above: 'santalucia', basis: 'fica no rio Guaporé, acima de Santa Lúcia (que leva {lag} h)' },
  // Castro Alves e Monte Claro ficam no rio das Antas, rio acima da 14 de Julho: a água delas leva pelo menos o tempo da 14 de Julho
  'dam:UHCA': { above: 'dam:UHQJ', basis: 'fica no rio das Antas, acima da usina 14 de Julho (que leva {lag} h)' },
  'dam:UHMC': { above: 'dam:UHQJ', basis: 'fica no rio das Antas, acima da usina 14 de Julho (que leva {lag} h)' },
};

/** Rio de cada ponto, para o subtítulo dos cartões */
export const STATION_RIVER: Record<string, string> = {
  'dam:UHQJ': 'Rio das Antas',
  'dam:UHCA': 'Rio das Antas',
  'dam:UHMC': 'Rio das Antas',
  linhajosejulio: 'Rio das Antas',
  santatereza: 'Rio Taquari',
  passocarreiro: 'Rio Carreiro',
  mucum: 'Rio Taquari',
  encantado: 'Rio Taquari',
  linhacolombo: 'Rio Guaporé',
  rocasales: 'Rio Taquari',
  lajeado: 'Rio Taquari',
  bomretirodosul: 'Rio Taquari',
  portomariante: 'Rio Taquari',
  taquari: 'Rio Taquari',
};

/** Estações exibidas no painel "Onda de cheia", de montante para jusante */
export const PROPAGATION_STATIONS: { slug: string; label: string }[] = [
  { slug: 'linhajosejulio', label: 'Linha José Júlio' },
  { slug: 'santatereza', label: 'Santa Tereza' },
  { slug: 'passocarreiro', label: 'Passo do Carreiro' },
  { slug: 'mucum', label: 'Muçum' },
  { slug: 'linhacolombo', label: 'Linha Colombo' },
  { slug: 'encantado', label: 'Encantado' },
  { slug: 'rocasales', label: 'Roca Sales' },
  { slug: 'lajeado', label: 'Lajeado' },
  { slug: 'bomretirodosul', label: 'Bom Retiro do Sul' },
  { slug: 'portomariante', label: 'Porto Mariante' },
  { slug: 'taquari', label: 'Taquari' },
];

/** Atraso total (horas) e distância de cada estação de montante até um destino, somando os trechos publicados pelo SGB. */
export function lagsToDestination(destSlug: string): { slug: string; lagHours: number; distanceKm: number | null }[] {
  const out: { slug: string; lagHours: number; distanceKm: number | null }[] = [];
  const walk = (to: string, acc: number, km: number | null) => {
    for (const r of PROPAGATION_REACHES.filter((x) => x.to === to)) {
      const total = acc + r.lagHours;
      const dist = km !== null && r.distanceKm !== null ? km + r.distanceKm : null;
      out.push({ slug: r.from, lagHours: total, distanceKm: dist });
      walk(r.from, total, dist);
    }
  };
  walk(destSlug, 0, 0);
  return out;
}

export interface UpstreamPoint {
  slug: string;
  /** Menor e maior tempo até o destino, em horas. Iguais quando o SGB publica o tempo; `max` null = "pelo menos `min`" */
  min: number;
  max: number | null;
  /** true = tempo publicado pelo SGB; false = intervalo deduzido da posição entre estações publicadas */
  published: boolean;
  distanceKm: number | null;
  basis?: string;
}

/** Todos os pontos rio acima de um destino: os da Tabela 5.9 do SGB e os que ficam entre eles (ver UNPUBLISHED_POSITION). */
export function upstreamOf(destSlug: string): UpstreamPoint[] {
  const pub = lagsToDestination(destSlug);
  const lagOf = (s: string) => (s === destSlug ? 0 : pub.find((p) => p.slug === s)?.lagHours);
  const out: UpstreamPoint[] = pub.map((p) => ({ slug: p.slug, min: p.lagHours, max: p.lagHours, published: true, distanceKm: p.distanceKm }));
  for (const [slug, pos] of Object.entries(UNPUBLISHED_POSITION)) {
    if (slug === destSlug) continue;
    if (pos.between) {
      const up = lagOf(pos.between[0]);
      const down = lagOf(pos.between[1]);
      if (up === undefined || down === undefined) continue;
      out.push({ slug, min: down, max: up, published: false, distanceKm: null, basis: pos.basis });
    } else if (pos.above) {
      const ref = lagOf(pos.above);
      if (ref === undefined) continue;
      out.push({ slug, min: ref, max: null, published: false, distanceKm: null, basis: pos.basis.replace('{lag}', String(ref)) });
    }
  }
  return out;
}
