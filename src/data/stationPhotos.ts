// Fotos de fundo das estações (como a de Lajeado). Todas vêm do Wikimedia Commons, com licença livre e crédito exibido na tela.
// `ilustrativa`: a foto é de outro ponto do mesmo rio/região (não há foto livre do local exato) e a tela diz isso.
export interface StationPhoto {
  src: string;
  author: string;
  license: string;
  url: string;
  ilustrativa?: boolean;
  /** o que a foto mostra, para o texto de crédito */
  what: string;
}

export const STATION_PHOTOS: Record<string, StationPhoto> = {
  passotainhas: {
    src: '/images/hero-passotainhas.jpg', what: 'Rio Tainhas', author: 'MariMelloBio', license: 'CC BY-SA 4.0',
    url: 'https://commons.wikimedia.org/wiki/File:Rio_Tainhas.jpg'
  },
  linhajosejulio: {
    src: '/images/hero-linhajosejulio.jpg', what: 'Vale do Rio das Antas', author: 'Rubenchriswiki', license: 'Domínio público',
    url: 'https://commons.wikimedia.org/wiki/File:R%C3%ADo_das_Antas_(RS),_Brazil.jpg'
  },
  santatereza: {
    src: '/images/hero-santatereza.jpg', what: 'Santa Tereza, RS', author: 'Luciano Rodegher', license: 'CC BY-SA 4.0',
    url: 'https://commons.wikimedia.org/wiki/File:Santa_Tereza,_Rio_Grande_do_Sul,_Brasil.jpg'
  },
  passocarreiro: {
    src: '/images/hero-passocarreiro.jpg', what: 'Vale do Rio das Antas, ao pôr do sol', author: 'Rafaela Ely', license: 'CC BY 2.0',
    url: 'https://commons.wikimedia.org/wiki/File:P%C3%B4r-do-sol_no_Vale_do_Rio_das_Antas_(5982770740).jpg', ilustrativa: true
  },
  linhacolombo: {
    src: '/images/hero-linhacolombo.jpg', what: 'Rio Taquari', author: 'Paulo Hopper', license: 'CC BY-SA 4.0',
    url: 'https://commons.wikimedia.org/wiki/File:Rio_Taquari,_Rio_Grande_do_Sul.jpg', ilustrativa: true
  }
};
