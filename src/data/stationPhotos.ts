// Fotos de fundo das cidades/estações: Wikimedia Commons (licença livre) e fotos de prefeituras. O crédito é um bloco mínimo no canto superior (PhotoCredit).
export interface StationPhoto {
  src: string;
  author?: string;
  license?: string;
  url?: string;
  /** crédito pronto (ex.: "Foto: Prefeitura de Encantado"); se existir, substitui autor e licença */
  credit?: string;
  /** o que a foto mostra (só documentação; não aparece na tela) */
  what: string;
}

const RAW_PHOTOS: Record<string, StationPhoto> = {
  passotainhas: {
    src: '/images/hero-passotainhas.jpg', what: 'Rio Tainhas', author: 'MariMelloBio', license: 'CC BY-SA 4.0',
    url: 'https://commons.wikimedia.org/wiki/File:Rio_Tainhas.jpg'
  },
  linhajosejulio: {
    src: '/images/hero-linhajosejulio.jpg', what: 'Vale do Rio das Antas', author: 'Rubenchriswiki', license: 'Domínio público',
    url: 'https://commons.wikimedia.org/wiki/File:R%C3%ADo_das_Antas_(RS),_Brazil.jpg'
  },
  santatereza: {
    src: '/images/hero-santatereza.jpg', what: 'Vista aérea de Santa Tereza'
  },
  passocarreiro: {
    src: '/images/hero-passocarreiro.jpg', what: 'Vale do Rio das Antas, ao pôr do sol', author: 'Rafaela Ely', license: 'CC BY 2.0',
    url: 'https://commons.wikimedia.org/wiki/File:P%C3%B4r-do-sol_no_Vale_do_Rio_das_Antas_(5982770740).jpg'
  },
  linhacolombo: {
    src: '/images/hero-linhacolombo.jpg', what: 'Rio Taquari', author: 'Paulo Hopper', license: 'CC BY-SA 4.0',
    url: 'https://commons.wikimedia.org/wiki/File:Rio_Taquari,_Rio_Grande_do_Sul.jpg'
  },
  saofranciscopaula: {
    src: '/images/hero-saofranciscopaula.jpg', what: 'Lago de São Francisco de Paula', author: 'Allanpin', license: 'CC BY-SA 3.0',
    url: 'https://commons.wikimedia.org/wiki/File:S%C3%A3o_Francisco_de_Paula_-_Rio_Grande_do_Sul.jpg'
  },
  antonioprado: {
    src: '/images/hero-antonioprado.jpg', what: 'Igreja de Antônio Prado', author: 'Marinelson Almeida - Traveling through Brazil from Niteroi, Brasil', license: 'CC BY 2.0',
    url: 'https://commons.wikimedia.org/wiki/File:Igreja_de_Antonio_Prado_-_RS_(7896712022).jpg'
  },
  guapore: {
    src: '/images/hero-guapore.jpg', what: 'Vista de Guaporé', author: 'Bresolin', license: 'CC BY-SA 3.0',
    url: 'https://commons.wikimedia.org/wiki/File:Guapor%C3%A9_(RS)_-_Vista_a_partir_do_Cristo.jpg'
  },
  rolante: {
    src: '/images/hero-rolante.jpg', what: 'Entrada de Rolante', author: 'Paulo RS Menezes', license: 'CC BY 3.0',
    url: 'https://commons.wikimedia.org/wiki/File:Entrada_de_Rolante_-_panoramio.jpg'
  },
  altorolante: {
    src: '/images/hero-altorolante.jpg', what: 'Igreja na RS-239, em Rolante', author: 'Paulo rsmenezes', license: 'CC BY-SA 3.0 br',
    url: 'https://commons.wikimedia.org/wiki/File:Igreja_na_RS-239,_Rolante_002.JPG'
  },
  canela: {
    src: '/images/hero-canela.jpg', what: 'Catedral de Pedra, Canela', author: 'MTur Destinos', license: 'Domínio público',
    url: 'https://commons.wikimedia.org/wiki/File:Renato_Soares_Catedral_de_Pedra_Canela_RS_02_(26012676417).jpg'
  },
  saovendelino: {
    src: '/images/hero-saovendelino.jpg', what: 'Fonte em frente à prefeitura de São Vendelino', author: 'Ludwig Bugre', license: 'CC BY 3.0',
    url: 'https://commons.wikimedia.org/wiki/File:Sao_Vendelino_Brunnen.jpg'
  },
  forqueta: {
    src: '/images/hero-forqueta.jpg', what: 'Ponte de ferro sobre o Rio Forqueta (Forqueta)'
  },
  mucum: {
    src: '/images/hero-mucum.jpg', what: 'Vista aérea de Muçum e ponte sobre o Rio Taquari'
  },
  feliz: {
    src: '/images/hero-feliz.jpg', what: 'Vista aérea de Feliz', author: 'Governo RS', license: 'CC BY-SA 4.0',
    url: 'https://commons.wikimedia.org/wiki/File:09.02.2026_%E2%80%93_Governador_autoriza_obras_em_rodovias_e_vistoria_conten%C3%A7%C3%A3o_em_encosta_no_munic%C3%ADpio_de_Feliz_-_55087220913.jpg'
  },
  montenegro: {
    src: '/images/hero-montenegro.jpg', what: 'Montenegro, às margens do Rio Caí', author: 'Douglas Costa Fotografia', license: 'CC BY-SA 4.0',
    url: 'https://commons.wikimedia.org/wiki/File:Montenegro_-_RS_-_Brasil_08.jpg'
  },
  taquara: {
    src: '/images/hero-taquara.jpg', what: 'Vista do Distrito de Padilha, em Taquara', author: 'Barroscicero', license: 'CC BY-SA 4.0',
    url: 'https://commons.wikimedia.org/wiki/File:Vis%C3%A3o_Parcial_do_Distrito_de_Padilha_Taquarara_RS,Brasil._19062018.jpg'
  },
  cachoeiradosul: {
    src: '/images/hero-cachoeiradosul.jpg', what: 'Catedral Nossa Senhora da Conceição, Cachoeira do Sul', author: 'Decostaemanuel', license: 'CC BY-SA 4.0',
    url: 'https://commons.wikimedia.org/wiki/File:Catedral_Nossa_Senhora_da_Concei%C3%A7%C3%A3o,_Cachoeira_do_Sul.JPG'
  },
  saoleopoldo: {
    src: '/images/hero-saoleopoldo.jpg', what: 'Ponte 25 de Julho, São Leopoldo', author: 'Kelly da Silva KS', license: 'CC BY-SA 4.0',
    url: 'https://commons.wikimedia.org/wiki/File:Vista_da_Ponte_25_de_Julho_-_S%C3%A3o_Leopoldo_-_RS.jpg'
  },
  portoalegre: {
    src: '/images/hero-portoalegre.jpg', what: 'Lago Guaíba, Porto Alegre', author: 'Cristine Denardi Huff', license: 'CC BY-SA 4.0',
    url: 'https://commons.wikimedia.org/wiki/File:Porto_Alegre_por_Cristine_Huff_24.jpg'
  },
  gravatai: {
    src: '/images/hero-gravatai.jpg', what: 'Vista do Morro Itacolomi, Gravataí', author: 'Danielgp', license: 'CC BY-SA 4.0',
    url: 'https://commons.wikimedia.org/wiki/File:Panor%C3%A2mica_vista_Itacolomi_Gravata%C3%AD_RS.JPG'
  },
  caxiasdosul: {
    src: '/images/hero-caxiasdosul.jpg', what: 'Lagoa do Rizzo, Caxias do Sul', author: 'Jackson Cardoso', license: 'CC BY-SA 4.0',
    url: 'https://commons.wikimedia.org/wiki/File:Lagoa_do_Rizzo.jpg'
  },
  auler: {
    src: '/images/hero-auler.jpg', what: 'Vista de Soledade', author: 'P. S. F. Freitas', license: 'CC BY-SA 4.0',
    url: 'https://commons.wikimedia.org/wiki/File:Soledade_seen_from_church.jpg'
  },
  bomretirodosul: {
    src: '/images/hero-bomretirodosul.jpg', what: 'Eclusa de Bom Retiro do Sul', author: 'Nandaaraujo', license: 'CC BY-SA 4.0',
    url: 'https://commons.wikimedia.org/wiki/File:Barragem_Eclusa_2.jpg'
  },
  encantado: {
    src: '/images/hero-encantado.jpg', what: 'Igreja Matriz de Encantado (vista aérea)'
  },
  barradofao: {
    src: '/images/hero-barradofao.jpg', what: 'Rio Forqueta em Barra do Fão'
  },
  rocasales: {
    src: '/images/hero-rocasales.jpg', what: 'Roca Sales e a ponte sobre o Rio Taquari'
  },
  estrela: {
    src: '/images/hero-estrela.jpg', what: 'Vista aérea de Estrela e o Rio Taquari ao pôr do sol'
  },
  cruzeirodosul: {
    src: '/images/hero-cruzeirodosul.jpg', what: 'Vista aérea de Cruzeiro do Sul e o Rio Taquari'
  },
  taquari: {
    src: '/images/hero-taquari.jpg', what: 'Vista aérea de Taquari e a Lagoa Armênia'
  },
  portomariante: {
    src: '/images/hero-portomariante.jpg', what: 'Vista aérea de Venâncio Aires (município de Porto Mariante)'
  },
  marau: {
    src: '/images/hero-marau.jpg', what: 'Vista aérea de Marau'
  },
  vacaria: {
    src: '/images/hero-vacaria.jpg', what: 'Vista aérea do centro de Vacaria e a Catedral'
  },
  ibiraiaras: {
    src: '/images/hero-ibiraiaras.jpg', what: 'Vista aérea de Ibiraiaras'
  },
  novapalmira: {
    src: '/images/hero-novapalmira.jpg', what: 'Vista aérea de Caxias do Sul', author: 'Ariel01928571', license: 'CC BY-SA 4.0',
    url: 'https://commons.wikimedia.org/wiki/File:Caxias_do_Sul.jpg'
  },
  linhagonzaga: {
    src: '/images/hero-linhagonzaga.jpg', what: 'Vista aérea de Caxias do Sul', author: 'Ariel01928571', license: 'CC BY-SA 4.0',
    url: 'https://commons.wikimedia.org/wiki/File:Caxias_do_Sul.jpg'
  },
  valereal: {
    src: '/images/hero-valereal.jpg', what: 'Vista aérea de Vale Real e o Rio Caí'
  },
  muitoscapoes: {
    src: '/images/hero-muitoscapoes.jpg', what: 'Igreja Matriz de Muitos Capões'
  },
  protasioalves: {
    src: '/images/hero-protasioalves.jpg', what: 'Viaduto ferroviário sobre o vale do Rio das Antas, Protásio Alves'
  },
  cotipora: {
    src: '/images/hero-cotipora.jpg', what: 'Vista aérea da Igreja Matriz e da praça de Cotiporã'
  },
  bomjesus: {
    src: '/images/hero-bomjesus.jpg', what: 'Ponte sobre o rio, Bom Jesus'
  },
  caraa: {
    src: '/images/hero-caraa.jpg', what: 'Rio com corredeira em Caraá'
  },
  arroiocaraa: {
    src: '/images/hero-arroiocaraa.jpg', what: 'Rio com corredeira em Caraá'
  },
  saosebastiaodocai: {
    src: '/images/hero-saosebastiaodocai.jpg', what: 'Vista aérea da praça e da igreja de São Sebastião do Caí'
  },
  donafrancisca: {
    src: '/images/hero-donafrancisca.jpg', what: 'Ponte sobre o lago em Dona Francisca'
  }
};

// Versão das fotos: o Cloudflare e os navegadores guardam /images/* por 24 h pelo nome do arquivo. Ao TROCAR uma foto mantendo o
// nome, aumente esta versão para forçar todos a baixarem a nova.
const PHOTO_VERSION = '20261108b';

export const STATION_PHOTOS: Record<string, StationPhoto> = Object.fromEntries(
  Object.entries(RAW_PHOTOS).map(([slug, photo]) => [slug, { ...photo, src: `${photo.src}?v=${PHOTO_VERSION}` }])
);
