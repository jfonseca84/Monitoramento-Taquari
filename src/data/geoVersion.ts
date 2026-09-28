// Versão dos arquivos estáticos de contorno das bacias (public/geo/*.json).
// Eles têm Cache-Control de 24h; sem isso, quem já visitou o site continua vendo o contorno
// antigo em cache por até 1 dia depois de qualquer correção. Aumente este número sempre que
// bacia-taquari-antas.json ou bacia-lago-guaiba.json forem atualizados, para forçar o navegador
// a buscar a versão nova na hora.
export const GEO_VERSION = 2;

export const withGeoVersion = (url: string): string => `${url}?v=${GEO_VERSION}`;
