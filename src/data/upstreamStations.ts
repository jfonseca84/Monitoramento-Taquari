// Rios (estações) acima de cada cidade, mostrados no card "rios acima" do topo da tela inicial, na ordem em que o card troca de um para o outro.
// Segue o curso dos rios do mapa (BasinMap FLOW_EDGES). Cidade que não está aqui não mostra o card.
const CHEGAM_EM_LAJEADO = ['santatereza', 'passocarreiro', 'mucum', 'encantado', 'rocasales', 'forqueta', 'barradofao'];

export const UPSTREAM_STATIONS: Record<string, string[]> = {
  lajeado: CHEGAM_EM_LAJEADO,
  // Abaixo de Lajeado: o próprio Lajeado vem primeiro, depois os rios que chegam até ele
  estrela: ['lajeado', ...CHEGAM_EM_LAJEADO],
  cruzeirodosul: ['lajeado', ...CHEGAM_EM_LAJEADO],
  bomretirodosul: ['lajeado', ...CHEGAM_EM_LAJEADO],
  portomariante: ['lajeado', ...CHEGAM_EM_LAJEADO],
  taquari: ['lajeado', ...CHEGAM_EM_LAJEADO],
  // Acima de Lajeado: os rios que chegam até a cidade
  rocasales: ['encantado', 'mucum', 'santatereza', 'passocarreiro', 'linhacolombo'],
  encantado: ['mucum', 'santatereza', 'passocarreiro'],
  mucum: ['santatereza', 'passocarreiro'],
  santatereza: ['linhajosejulio', 'passotainhas'],
  barradofao: ['forqueta'],
  // Porto Alegre (Guaíba): os rios que chegam até ele, dois pontos acima por rio (o mais perto primeiro):
  // Jacuí, Taquari (que deságua no Jacuí), Caí, Sinos e Gravataí
  portoalegre: ['riopardo', 'cachoeiradosul', 'taquari', 'estrela', 'saosebastiaodocai', 'feliz', 'saoleopoldo', 'taquara', 'gravatai']
};
