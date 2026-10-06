// Diretório de prefeituras e Defesas Civis dos municípios que aparecem no site.
// Todos os dados foram conferidos em 06/10/2026 nas páginas oficiais de cada prefeitura (site, "Telefones úteis",
// "Fale conosco", página da Defesa Civil). Campo ausente = a prefeitura não divulga essa informação no site oficial;
// nunca preencher com dado presumido. O município de cada estação vem do cadastro da ANA/SGB.

export type Regiao = 'Vale do Taquari' | 'Bacia do Guaíba';

export interface ContatoOrgao {
  telefones: string[];
  endereco?: string;
  email?: string;
  // Página oficial do órgão (para a Defesa Civil: a página da Defesa Civil no site da prefeitura, quando existe)
  url?: string;
}

export interface Municipio {
  nome: string;
  regiao: Regiao;
  // Estações de monitoramento do site que ficam neste município
  estacoes: string[];
  site: string;
  prefeitura: ContatoOrgao;
  defesaCivil: ContatoOrgao;
}

// Número nacional de emergência da Defesa Civil
export const DEFESA_CIVIL_EMERGENCIA = '199';

export const DATA_CONFERENCIA = '06/10/2026';

export const MUNICIPIOS: Municipio[] = [
  // ---- Vale do Taquari (bacia do Taquari-Antas) ----
  {
    nome: 'Jaquirana',
    regiao: 'Vale do Taquari',
    estacoes: ['Passo Tainhas'],
    site: 'https://www.jaquirana.rs.gov.br',
    prefeitura: { telefones: ['(54) 3196-3105'], endereco: 'Rua Inácio Rodrigues, 451, Jaquirana - RS, CEP 95420-000' },
    defesaCivil: { telefones: [] }
  },
  {
    nome: 'Santa Tereza',
    regiao: 'Vale do Taquari',
    estacoes: ['Linha José Júlio', 'Santa Tereza'],
    site: 'https://www.santatereza.rs.gov.br',
    prefeitura: { telefones: ['(54) 3456-1033'], endereco: 'Av. Itália, 474, Centro, Santa Tereza - RS, CEP 95715-000' },
    defesaCivil: { telefones: [] }
  },
  {
    nome: 'Guaporé',
    regiao: 'Vale do Taquari',
    estacoes: ['Passo Carreiro', 'Linha Colombo'],
    site: 'https://www.guapore.rs.gov.br',
    prefeitura: {
      telefones: ['0800 054 0067'],
      endereco: 'Av. Silvio Sanson, 1135, Centro, Guaporé - RS, CEP 99200-000',
      email: 'prefeitura@guapore.rs.gov.br'
    },
    defesaCivil: { telefones: ['(54) 99922-2890', '0800 054 0067 (ramal 269)'], url: 'https://www.guapore.rs.gov.br/secretarias/sec-de-seguranca-publica-e-transito' }
  },
  {
    nome: 'Muçum',
    regiao: 'Vale do Taquari',
    estacoes: ['Muçum'],
    site: 'https://mucum.rs.gov.br',
    prefeitura: {
      telefones: ['(51) 99899-1661'],
      endereco: 'Av. Borges de Medeiros, 50, Centro, Muçum - RS, CEP 95970-000',
      email: 'contato@mucum.rs.gov.br'
    },
    defesaCivil: { telefones: [], url: 'https://mucum.rs.gov.br/portal/defesa-civil' }
  },
  {
    nome: 'Encantado',
    regiao: 'Vale do Taquari',
    estacoes: ['Encantado'],
    site: 'https://encantado.rs.gov.br',
    prefeitura: {
      telefones: ['(51) 3751-0100'],
      endereco: 'Rua Monsenhor Scalabrini, 1047, Centro, Encantado - RS, CEP 95960-000',
      email: 'gabinete@encantado-rs.com.br'
    },
    defesaCivil: { telefones: ['(51) 98017-8016'], url: 'https://encantado.rs.gov.br/secretaria/id/1012/?defesa-civil.html' }
  },
  {
    nome: 'Roca Sales',
    regiao: 'Vale do Taquari',
    estacoes: ['Roca Sales'],
    site: 'https://www.rocasales.rs.gov.br',
    prefeitura: {
      telefones: ['(51) 3753-2166'],
      endereco: 'Rua Eliseu Orlandini, 51, Centro, Roca Sales - RS, CEP 95735-000',
      email: 'gabinete@rocasales.rs.gov.br'
    },
    defesaCivil: { telefones: [] }
  },
  {
    nome: 'Travesseiro',
    regiao: 'Vale do Taquari',
    estacoes: ['Barra do Fão'],
    site: 'https://travesseiro.rs.gov.br',
    prefeitura: {
      telefones: ['(51) 3759-1122'],
      endereco: 'Rua Esperança, 575, Centro, Travesseiro - RS',
      email: 'ouvidoria@travesseiro.rs.gov.br'
    },
    defesaCivil: { telefones: [] }
  },
  {
    nome: 'Lajeado',
    regiao: 'Vale do Taquari',
    estacoes: ['Lajeado'],
    site: 'https://www.lajeado.rs.gov.br',
    prefeitura: {
      telefones: ['(51) 3982-1000'],
      endereco: 'Rua Cel. Júlio May, 242, Centro, Lajeado - RS',
      email: 'ouvidoria@lajeado.rs.gov.br'
    },
    defesaCivil: {
      telefones: ['(51) 3982-1150', '(51) 99828-4971'],
      endereco: 'Av. Parque do Imigrante, s/nº, Alto do Parque (junto ao Parque do Imigrante), Lajeado - RS',
      email: 'defesacivil@lajeado.rs.gov.br',
      url: 'https://www.lajeado.rs.gov.br/conteudo/3489/1004/3059?titulo=SEGURAN%C3%87A+P%C3%9ABLICA'
    }
  },
  {
    nome: 'Estrela',
    regiao: 'Vale do Taquari',
    estacoes: ['Estrela'],
    site: 'https://estrela.rs.gov.br',
    prefeitura: { telefones: ['(51) 3981-1000'], endereco: 'Rua Júlio de Castilhos, 380, Centro, Estrela - RS, CEP 95880-000' },
    defesaCivil: { telefones: [], url: 'https://estrela.rs.gov.br/cidadao/pagina/defesa-civil' }
  },
  {
    nome: 'Cruzeiro do Sul',
    regiao: 'Vale do Taquari',
    estacoes: ['Cruzeiro do Sul'],
    site: 'https://cruzeiro.rs.gov.br',
    prefeitura: { telefones: ['(51) 3764-1144'], endereco: 'Rua São Gabriel, 72, Centro, Cruzeiro do Sul - RS, CEP 95930-000' },
    defesaCivil: {
      telefones: ['(51) 98184-7952'],
      endereco: 'Rua São Gabriel, 72, Centro, Cruzeiro do Sul - RS',
      email: 'defesa-civil@cruzeiro.rs.gov.br'
    }
  },
  {
    nome: 'Bom Retiro do Sul',
    regiao: 'Vale do Taquari',
    estacoes: ['Bom Retiro do Sul'],
    site: 'https://bomretirodosul.rs.gov.br',
    prefeitura: {
      telefones: ['(51) 3766-1255'],
      endereco: 'Rua Sen. Pinheiro Machado, 35, Centro, Bom Retiro do Sul - RS, CEP 95870-000',
      email: 'contato@bomretirodosul.rs.gov.br'
    },
    defesaCivil: { telefones: ['(51) 2358-0500', '(51) 99845-8661'], url: 'https://bomretirodosul.rs.gov.br/pagina/view/16/defesa-civil' }
  },
  {
    nome: 'Venâncio Aires',
    regiao: 'Vale do Taquari',
    estacoes: ['Porto Mariante'],
    site: 'https://www.venancioaires.rs.gov.br',
    prefeitura: {
      telefones: ['(51) 3983-1000', '(51) 2183-0205', '0800 8080 141'],
      endereco: 'Rua Osvaldo Aranha, 634, Venâncio Aires - RS, CEP 95800-000'
    },
    defesaCivil: {
      telefones: ['(51) 2183-0267', '(51) 2183-0237'],
      endereco: "Rua Conde D'Eu, 138, Aviação, Venâncio Aires - RS (Secretaria de Segurança Pública e Defesa Civil)",
      email: 'secseguranca@venancioaires.rs.gov.br',
      url: 'https://www.venancioaires.rs.gov.br/view_secretaria.xhtml?departamento=13'
    }
  },
  {
    nome: 'Taquari',
    regiao: 'Vale do Taquari',
    estacoes: ['Taquari'],
    site: 'https://www.taquari.rs.gov.br',
    prefeitura: {
      telefones: ['(51) 3653-6200'],
      endereco: 'Rua Osvaldo Aranha, 1790, Centro, Taquari - RS, CEP 95860-000',
      email: 'gabinete@taquari.rs.gov.br'
    },
    defesaCivil: { telefones: [] }
  },

  // ---- Bacia do Guaíba ----
  {
    nome: 'Dona Francisca',
    regiao: 'Bacia do Guaíba',
    estacoes: ['Dona Francisca'],
    site: 'https://donafrancisca.rs.gov.br',
    prefeitura: {
      telefones: ['(55) 99139-4996'],
      endereco: 'Rua do Comércio, 619, Centro, Dona Francisca - RS, CEP 97280-000',
      email: 'administracao@donafrancisca.rs.gov.br'
    },
    defesaCivil: { telefones: [] }
  },
  {
    nome: 'Cachoeira do Sul',
    regiao: 'Bacia do Guaíba',
    estacoes: ['Cachoeira do Sul'],
    site: 'https://www.cachoeiradosul.rs.gov.br',
    prefeitura: { telefones: ['(51) 99468-9491'], endereco: 'Rua XV de Novembro, 364, Centro, Cachoeira do Sul - RS, CEP 96508-750' },
    defesaCivil: { telefones: ['(51) 99468-9491'], endereco: 'Rua XV de Novembro, 364, Centro, Cachoeira do Sul - RS' }
  },
  {
    nome: 'Rio Pardo',
    regiao: 'Bacia do Guaíba',
    estacoes: ['Rio Pardo'],
    site: 'https://www.riopardo.rs.gov.br',
    prefeitura: { telefones: ['(51) 3731-1225'], endereco: 'Rua Andrade Neves, 324, Centro, Rio Pardo - RS, CEP 96640-000' },
    defesaCivil: { telefones: [] }
  },
  {
    nome: 'Feliz',
    regiao: 'Bacia do Guaíba',
    estacoes: ['Feliz'],
    site: 'https://www.feliz.rs.gov.br',
    prefeitura: { telefones: ['0800 0900 114'], endereco: 'Rua Pinheiro Machado, 55, Centro, Feliz - RS, CEP 95770-000' },
    defesaCivil: { telefones: ['(51) 99949-0756'], url: 'https://www.feliz.rs.gov.br/site/telefones-de-emergencia' }
  },
  {
    nome: 'São Sebastião do Caí',
    regiao: 'Bacia do Guaíba',
    estacoes: ['São Sebastião do Caí'],
    site: 'http://www.saosebastiaodocai.rs.gov.br/site/',
    prefeitura: {
      telefones: ['(51) 3635-2500'],
      endereco: 'Rua Marechal Floriano Peixoto, 426, Centro, São Sebastião do Caí - RS',
      email: 'ouvidoria@saosebastiaodocai.rs.gov.br'
    },
    defesaCivil: { telefones: ['(51) 98050-9627'], url: 'http://www.saosebastiaodocai.rs.gov.br/site/defesa-civil/' }
  },
  {
    nome: 'Montenegro',
    regiao: 'Bacia do Guaíba',
    estacoes: ['Montenegro'],
    site: 'https://www.montenegro.rs.gov.br',
    prefeitura: {
      telefones: ['(51) 3649-8200'],
      endereco: 'Rua Ramiro Barcelos, 2993, Centro Administrativo, Montenegro - RS, CEP 92510-275',
      email: 'ouvidoria@montenegro.rs.gov.br'
    },
    defesaCivil: {
      telefones: ['(51) 3632-4784', '(51) 99680-8208', '(51) 98189-9347'],
      endereco: 'Av. Ernesto Popp, s/nº (junto ao Corpo de Bombeiros), Montenegro - RS',
      email: 'defesacivil@montenegro.rs.gov.br',
      url: 'https://www.montenegro.rs.gov.br/municipio/secretarias-1/gabinete-do-prefeito/orgaos-de-cooperacao/defesa-civil'
    }
  },
  {
    nome: 'Taquara',
    regiao: 'Bacia do Guaíba',
    estacoes: ['Taquara'],
    site: 'https://www.taquara.rs.gov.br',
    prefeitura: {
      telefones: ['(51) 3541-9200'],
      endereco: 'Rua Tristão Monteiro, 1278, Taquara - RS',
      email: 'gabinete@taquara.rs.gov.br'
    },
    defesaCivil: {
      telefones: ['(51) 3541-9200 (ramais 235 ou 285)', '(51) 99447-6038'],
      endereco: 'Rua Tristão Monteiro, 1278 (junto à Prefeitura), Taquara - RS',
      email: 'recepcaoma@taquara.rs.gov.br',
      url: 'http://www.taquara.rs.gov.br/conteudo/3476/910/3724?titulo=MEIO+AMBIENTE%2C+DEFESA+CIVIL...'
    }
  },
  {
    nome: 'São Leopoldo',
    regiao: 'Bacia do Guaíba',
    estacoes: ['São Leopoldo'],
    site: 'https://www.saoleopoldo.rs.gov.br',
    prefeitura: {
      telefones: ['(51) 2200-0201'],
      endereco: 'Av. Dom João Becker, 754, Centro, São Leopoldo - RS, CEP 93010-010',
      email: 'ouvidoria@saoleopoldo.rs.gov.br'
    },
    defesaCivil: {
      telefones: ['(51) 2200-0633'],
      endereco: 'Rua Adão Hoefel, 73, Rio dos Sinos, São Leopoldo - RS',
      email: 'defesacivil@saoleopoldo.rs.gov.br',
      url: 'http://www.saoleopoldo.rs.gov.br/conteudo/5334/1?titulo=DEFESA+CIVIL'
    }
  },
  {
    nome: 'Gravataí',
    regiao: 'Bacia do Guaíba',
    estacoes: ['Gravataí'],
    site: 'https://gravatai.atende.net',
    prefeitura: {
      telefones: ['(51) 3600-7001', '(51) 3600-7002'],
      endereco: 'Rua Itacolomi, 3600, São Vicente, Gravataí - RS, CEP 94155-052',
      email: 'gp@gravatai.rs.gov.br'
    },
    defesaCivil: { telefones: ['(51) 3600-7689'], url: 'https://gravatai.atende.net/subportal/defesa-civil' }
  },
  {
    nome: 'Porto Alegre',
    regiao: 'Bacia do Guaíba',
    estacoes: ['Porto Alegre'],
    site: 'https://prefeitura.poa.br',
    prefeitura: {
      telefones: ['156', '(51) 3289-0156'],
      endereco: 'Praça Montevidéu, 10, Centro Histórico, Porto Alegre - RS, CEP 90010-170'
    },
    defesaCivil: {
      telefones: ['(51) 3289-0199'],
      endereco: 'Rua Buenos Aires, 156, Jardim Botânico, Porto Alegre - RS (atendimento 24 horas)',
      email: 'defesacivil@portoalegre.rs.gov.br',
      url: 'https://prefeitura.poa.br/defesa-civil'
    }
  }
];
