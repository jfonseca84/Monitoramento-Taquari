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
];

/** Estações exibidas no painel "Onda a caminho", de montante para jusante */
export const PROPAGATION_STATIONS: { slug: string; label: string }[] = [
  { slug: 'linhajosejulio', label: 'Linha José Júlio' },
  { slug: 'passocarreiro', label: 'Passo do Carreiro' },
  { slug: 'mucum', label: 'Muçum' },
  { slug: 'encantado', label: 'Encantado' },
  { slug: 'rocasales', label: 'Roca Sales' },
  { slug: 'lajeado', label: 'Lajeado' },
  { slug: 'bomretirodosul', label: 'Bom Retiro do Sul' },
  { slug: 'portomariante', label: 'Porto Mariante' },
  { slug: 'taquari', label: 'Taquari' },
];

/** Atraso total (horas) de cada estação de montante até um destino, somando os trechos publicados pelo SGB. */
export function lagsToDestination(destSlug: string): { slug: string; lagHours: number }[] {
  const out: { slug: string; lagHours: number }[] = [];
  const walk = (to: string, acc: number) => {
    for (const r of PROPAGATION_REACHES.filter((x) => x.to === to)) {
      const total = acc + r.lagHours;
      out.push({ slug: r.from, lagHours: total });
      walk(r.from, total);
    }
  };
  walk(destSlug, 0);
  return out;
}
