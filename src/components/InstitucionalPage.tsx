import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, Globe, Landmark, Mail, MapPin, Phone, ShieldAlert, Waves, X } from 'lucide-react';
import { HOME_FONT, SURFACE_A, SURFACE_B, SECTION_PAD } from './homeTheme';
import { Footer } from './Footer';
import { SectionTitle } from './ContactPage';
import { ContatoOrgao, DATA_CONFERENCIA, DEFESA_CIVIL_EMERGENCIA, MUNICIPIOS, Municipio, Regiao } from '../data/institucionalData';

export type InstitucionalKind = 'prefeituras' | 'defesa-civil';

interface InstitucionalPageProps {
  kind: InstitucionalKind;
}

const TEXTOS: Record<InstitucionalKind, { titulo: string; descricao: string; Icon: React.ComponentType<{ className?: string }>; plural: string; busca: string }> = {
  prefeituras: {
    titulo: 'Prefeituras Municipais',
    descricao: 'Diretório oficial de contatos, ouvidorias e portais institucionais dos municípios do Vale do Taquari e Bacia do Guaíba.',
    Icon: Landmark,
    plural: 'Prefeituras',
    busca: 'Buscar prefeitura, município ou estação…'
  },
  'defesa-civil': {
    titulo: 'Defesa Civil',
    descricao: 'Diretório oficial de contatos, canais de emergência e portais institucionais das Defesas Civis dos municípios do Vale do Taquari e Bacia do Guaíba.',
    Icon: ShieldAlert,
    plural: 'Defesas Civis',
    busca: 'Buscar Defesa Civil, município ou estação…'
  }
};

const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const soDigitos = (s: string) => s.replace(/[^\d]/g, '');
// "(51) 3982-1150 (ramais 235)" -> tel:+555139821150 ; só vira link quando o texto começa com o número
const telHref = (t: string) => {
  const m = t.match(/^(\(?\d{2}\)?\s?\d{4,5}-?\d{4}|0800[\s\d]+\d|\d{3})/);
  if (!m) return null;
  const d = soDigitos(m[1]);
  return d.length >= 10 && !d.startsWith('0800') ? `tel:+55${d}` : `tel:${d}`;
};

// Lupa igual à da página Início (anel + cabo)
const SearchGlyph: React.FC = () => (
  <span aria-hidden="true" className="relative block w-[26px] h-[26px] border-4 border-[var(--hm-text)] rounded-full">
    <span className="absolute w-1 h-3 bg-[var(--hm-text)] -left-1.5 -bottom-[11px] rotate-45 rounded-sm" />
  </span>
);

const Linha: React.FC<{ Icon: React.ComponentType<{ className?: string }>; children: React.ReactNode }> = ({ Icon, children }) => (
  <div className="flex items-start gap-2.5 text-[13.5px] leading-snug">
    <Icon className="w-4 h-4 mt-[2px] shrink-0 text-[var(--hm-muted)]" />
    <div className="min-w-0 flex-1 text-[var(--hm-soft)]">{children}</div>
  </div>
);

const Cartao: React.FC<{ m: Municipio; kind: InstitucionalKind }> = ({ m, kind }) => {
  const o: ContatoOrgao = kind === 'prefeituras' ? m.prefeitura : m.defesaCivil;
  const pagina = kind === 'defesa-civil' && o.url ? o.url : m.site;
  const semTelefone = o.telefones.length === 0;

  return (
    <article className="rounded-[10px] border border-[var(--hm-line)] bg-[var(--hm-a)] p-4 sm:p-5 flex flex-col gap-3">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="m-0 text-[18px] font-extrabold leading-tight notranslate" translate="no">{m.nome}</h3>
          {m.estacoes.length > 0 && (
            <p className="m-0 mt-1 flex items-center gap-1.5 text-[11.5px] text-[var(--hm-muted)]">
              <Waves className="w-3.5 h-3.5 shrink-0" />
              <span className="min-w-0">{m.estacoes.length > 1 ? 'Estações' : 'Estação'} no site: {m.estacoes.join(', ')}</span>
            </p>
          )}
        </div>
        <span className="shrink-0 rounded-[5px] px-1.5 py-[3px] text-[10px] font-extrabold tracking-[0.04em] bg-[var(--hm-line-soft)] text-[var(--hm-soft)]">
          {m.regiao === 'Vale do Taquari' ? 'VALE DO TAQUARI' : 'BACIA DO GUAÍBA'}
        </span>
      </header>

      <div className="flex flex-col gap-2">
        {semTelefone ? (
          <Linha Icon={Phone}>
            <span className="text-[var(--hm-muted)]">
              {kind === 'defesa-civil' ? 'Telefone municipal não divulgado no site oficial.' : 'Telefone não divulgado no site oficial.'}
            </span>
            {kind === 'defesa-civil' && (
              <>
                {' '}
                Emergência:{' '}
                <a href={`tel:${DEFESA_CIVIL_EMERGENCIA}`} className="font-extrabold text-[var(--hm-text)] hover:underline">
                  {DEFESA_CIVIL_EMERGENCIA}
                </a>
              </>
            )}
          </Linha>
        ) : (
          <Linha Icon={Phone}>
            <div className="flex flex-col gap-0.5">
              {o.telefones.map((tel) => {
                const href = telHref(tel);
                return href ? (
                  <a key={tel} href={href} className="font-semibold text-[var(--hm-text)] hover:underline w-fit">
                    {tel}
                  </a>
                ) : (
                  <span key={tel} className="font-semibold text-[var(--hm-text)]">{tel}</span>
                );
              })}
            </div>
          </Linha>
        )}
        {o.endereco && <Linha Icon={MapPin}>{o.endereco}</Linha>}
        {o.email && (
          <Linha Icon={Mail}>
            <a href={`mailto:${o.email}`} className="break-all hover:underline text-[var(--hm-accent)]">{o.email}</a>
          </Linha>
        )}
      </div>

      <footer className="mt-auto pt-1 flex flex-wrap items-center gap-x-4 gap-y-1.5">
        <a
          href={pagina}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-[12.5px] font-bold text-[var(--hm-accent)] hover:underline"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          {kind === 'defesa-civil' && o.url ? 'Página da Defesa Civil' : 'Portal oficial'}
        </a>
        {kind === 'defesa-civil' && o.url && (
          <a href={m.site} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--hm-muted)] hover:underline">
            <Globe className="w-3.5 h-3.5" /> Prefeitura
          </a>
        )}
      </footer>
    </article>
  );
};

export const InstitucionalPage: React.FC<InstitucionalPageProps> = ({ kind }) => {
  const [busca, setBusca] = useState('');
  const [aberta, setAberta] = useState(false);
  const [regiao, setRegiao] = useState<Regiao | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const t = TEXTOS[kind];

  useEffect(() => {
    if (aberta) inputRef.current?.focus();
  }, [aberta]);

  const fechar = () => {
    setAberta(false);
    setBusca('');
  };

  const totais = useMemo(
    () => ({
      total: MUNICIPIOS.length,
      vale: MUNICIPIOS.filter((m) => m.regiao === 'Vale do Taquari').length,
      guaiba: MUNICIPIOS.filter((m) => m.regiao === 'Bacia do Guaíba').length,
      portais: new Set(MUNICIPIOS.map((m) => m.site)).size
    }),
    []
  );

  const lista = useMemo(() => {
    const q = semAcento(busca.trim());
    return MUNICIPIOS.filter((m) => {
      if (regiao && m.regiao !== regiao) return false;
      if (!q) return true;
      const o = kind === 'prefeituras' ? m.prefeitura : m.defesaCivil;
      const palheiro = semAcento([m.nome, m.regiao, ...m.estacoes, ...o.telefones, o.endereco ?? '', o.email ?? ''].join(' '));
      return palheiro.includes(q);
    });
  }, [busca, regiao, kind]);

  const itens: { id: string; label: string; valor: number; Icon: React.ComponentType<{ className?: string }>; filtro?: Regiao | null; clicavel: boolean }[] = [
    { id: 'total', label: t.plural, valor: totais.total, Icon: t.Icon, filtro: null, clicavel: true },
    { id: 'vale', label: 'Vale do Taquari', valor: totais.vale, Icon: Waves, filtro: 'Vale do Taquari', clicavel: true },
    { id: 'guaiba', label: 'Bacia do Guaíba', valor: totais.guaiba, Icon: Waves, filtro: 'Bacia do Guaíba', clicavel: true },
    { id: 'portais', label: 'Portais oficiais', valor: totais.portais, Icon: Globe, clicavel: false }
  ];

  return (
    <div className={`${HOME_FONT} flex flex-col lg:grid lg:grid-cols-[minmax(260px,0.62fr)_minmax(0,1.6fr)_150px] lg:h-[calc(100vh-56px)] lg:overflow-hidden text-[var(--hm-text)]`}>
      {/* DIREITA: números (no celular vira uma fileira no topo) */}
      <aside className="order-1 lg:order-3 lg:h-full min-h-0 flex flex-col bg-[var(--hm-side)] max-lg:border-b max-lg:border-[var(--hm-line)]">
        <div className="hidden lg:block sticky top-0 z-10 shrink-0 pt-3.5 pb-0 px-2 text-center leading-[1.1] bg-[var(--hm-side)] shadow-[0_1px_0_rgba(255,255,255,0.03)]">
          <div className="text-[11px] font-light whitespace-nowrap">{t.plural} em</div>
          <div className="text-xl font-extrabold whitespace-nowrap">Números</div>
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-full h-4 bg-gradient-to-b from-[var(--hm-side)] to-transparent" />
        </div>
        <div aria-hidden className="hidden lg:block shrink-0 h-3" />
        <nav aria-label={`${t.plural} em números`} className="grid grid-cols-4 lg:flex lg:flex-col overflow-y-auto no-scrollbar">
          {itens.map(({ id, label, valor, Icon, filtro, clicavel }) => {
            const on = clicavel && (filtro ?? null) === regiao;
            const conteudo = (
              <>
                <Icon className="w-5 h-5 lg:w-6 lg:h-6 shrink-0" />
                <span className="text-[22px] lg:text-[26px] font-black leading-none tabular-nums">{valor}</span>
                <span className="text-[clamp(9px,2.4vw,11px)] lg:text-[11px] font-extrabold leading-tight text-center">{label}</span>
              </>
            );
            const base = 'flex-none lg:h-[104px] py-3 px-1.5 flex flex-col items-center justify-center gap-1';
            return clicavel ? (
              <button
                key={id}
                type="button"
                aria-pressed={on}
                onClick={() => setRegiao(filtro ?? null)}
                className={`${base} cursor-pointer ${on ? 'lg:pl-5 bg-[var(--hm-sel-bg)] text-[var(--hm-sel-text)] lg:[clip-path:polygon(14px_0,100%_0,100%_100%,14px_100%,0_50%)]' : 'text-[var(--hm-text)] hover:bg-[var(--hm-hover)]'}`}
              >
                {conteudo}
              </button>
            ) : (
              <div key={id} className={`${base} text-[var(--hm-text)]`}>
                {conteudo}
              </div>
            );
          })}
        </nav>
      </aside>

      {/* CENTRO: cabeçalho com lupa e lista */}
      <div data-main-scroll className="order-2 min-w-0 lg:h-full lg:overflow-y-auto no-scrollbar bg-[var(--hm-a)]">
        {/* Igual ao da Início: lupa | divisor | título. A lupa abre o campo de busca no lugar do título */}
        <div className={`${SURFACE_A} flex items-center gap-5 sm:gap-7 py-5 sm:py-[26px] px-5 sm:px-9`}>
          <button
            type="button"
            onClick={() => (aberta ? fechar() : setAberta(true))}
            aria-label={aberta ? 'Fechar busca' : t.busca}
            aria-expanded={aberta}
            title={t.busca}
            className="shrink-0 p-1 -m-1 rounded-md cursor-pointer hover:bg-[var(--hm-hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--hm-accent)]"
          >
            <SearchGlyph />
          </button>
          <span aria-hidden="true" className="w-px h-12 bg-[var(--hm-line)] shrink-0" />
          {aberta ? (
            <div className="flex-1 min-w-0 flex items-center gap-3">
              <input
                ref={inputRef}
                type="text"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                onKeyDown={(e) => e.key === 'Escape' && fechar()}
                placeholder={t.busca}
                aria-label={t.busca}
                autoComplete="off"
                className="flex-1 min-w-0 bg-white text-[#1B222B] placeholder:text-[#8A9199] rounded-lg px-4 py-2.5 sm:py-3 border-0 outline-none focus-visible:ring-2 focus-visible:ring-[#7CC3E6] text-[20px] sm:text-[26px] font-extrabold tracking-[-0.02em]"
              />
              <button
                type="button"
                onClick={fechar}
                aria-label="Fechar busca"
                className="shrink-0 p-2 rounded-md text-[var(--hm-muted)] hover:text-[var(--hm-text)] hover:bg-[var(--hm-hover)] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          ) : (
            <h1 className="m-0 text-[28px] sm:text-[50px] font-black tracking-[-0.03em] leading-[1.15] sm:truncate">{t.titulo}</h1>
          )}
        </div>

        <section className={`${SURFACE_B} ${SECTION_PAD} pt-8 sm:pt-10 pb-10 sm:pb-12`}>
          <div className="max-w-[980px]">
            {kind === 'defesa-civil' && (
              <a
                href={`tel:${DEFESA_CIVIL_EMERGENCIA}`}
                className="mb-5 flex items-center gap-3 rounded-[10px] border border-[var(--hm-line)] px-4 py-3 text-[13.5px] hover:bg-[var(--hm-hover)]"
              >
                <Phone className="w-5 h-5 shrink-0 text-[#C63B2F]" />
                <span>
                  Em emergência, ligue para a Defesa Civil: <strong className="font-extrabold">{DEFESA_CIVIL_EMERGENCIA}</strong>
                </span>
              </a>
            )}

            {lista.length === 0 ? (
              <div className="py-12 text-center text-[14px] text-[var(--hm-muted)]">
                Nenhum município encontrado{busca.trim() ? ` para "${busca.trim()}"` : ''}.
                <div>
                  <button
                    type="button"
                    onClick={() => {
                      fechar();
                      setRegiao(null);
                    }}
                    className="mt-3 inline-flex items-center gap-2 px-4 py-2 rounded-[8px] border border-[var(--hm-line)] text-[13px] font-semibold text-[var(--hm-soft)] hover:bg-[var(--hm-hover)] cursor-pointer"
                  >
                    Limpar filtros
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                {lista.map((m) => (
                  <Cartao key={m.nome} m={m} kind={kind} />
                ))}
              </div>
            )}

            <p className="mt-6 text-[11.5px] leading-relaxed text-[var(--hm-muted)]">
              Contatos conferidos em {DATA_CONFERENCIA} nos sites oficiais das prefeituras. Informações podem mudar: em caso de dúvida, confirme no portal do município.
            </p>
          </div>
        </section>

        <Footer className="hidden lg:block" />
      </div>

      {/* ESQUERDA (onde fica o mapa no Início): apresentação */}
      <section
        className="order-3 lg:order-1 relative lg:h-full min-h-[240px] overflow-hidden bg-[var(--map-bg)] text-[var(--map-text)]"
        style={{ '--hm-text': 'var(--map-text)', '--hm-soft': 'var(--map-soft)', '--hm-muted': 'var(--map-muted)', '--hm-accent': 'var(--map-edge)' } as React.CSSProperties}
      >
        <div className="h-full overflow-y-auto no-scrollbar px-7 pt-9 pb-12">
          <SectionTitle bar={false}>{t.titulo}</SectionTitle>
          <p className="text-[16px] leading-[1.65] text-[var(--hm-soft)]">{t.descricao}</p>
        </div>
        <div className="absolute inset-x-0 bottom-2 text-center text-[10px] text-[var(--map-faint)] pointer-events-none">
          © {new Date().getFullYear()} Nível Taquari. Todos os direitos reservados.
        </div>
      </section>
    </div>
  );
};
