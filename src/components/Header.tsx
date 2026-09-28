import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Lock, Menu, Moon, Pencil, Sun, X } from 'lucide-react';
import { ConnectionStatusType } from '../lib/supabase';
import { useSiteSettings } from '../context/SiteSettingsContext';
import { useVisualEditor } from '../context/VisualEditorContext';

interface HeaderProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  onOpenAdmin?: () => void;
  isSyncing?: boolean;
  theme?: 'dark' | 'light';
  onToggleTheme?: () => void;
  connectionStatus?: ConnectionStatusType;
  lastUpdatedText?: string;
}

// Menu do layout novo. Por enquanto só a página Início está ativa; as demais
// ficam visíveis porém desativadas até receberem o novo design.
const NAV_ITEMS = [
  { id: 'inicio', label: 'INÍCIO' },
  { id: 'centro-analises', label: 'CENTRO DE ANÁLISES' },
  { id: 'cameras', label: 'CÂMERAS' },
  { id: 'historico', label: 'HISTÓRICO' },
  { id: 'alertas', label: 'ALERTAS' },
  { id: 'noticias', label: 'NOTÍCIAS' },
  { id: 'institucional', label: 'INSTITUCIONAL', caret: true },
  { id: 'sobre', label: 'SOBRE' },
  { id: 'contato', label: 'CONTATO' }
];
const ENABLED_NAV_ITEMS = ['inicio', 'historico', 'contato', 'sobre'];

// Descrição abaixo do nome do site no cabeçalho (fixa; site_subtitle segue valendo no título da aba, rodapé e Sobre)
const LOGO_TAGLINE = 'O VALE BEM INFORMADO';
// Título exibido no cabeçalho (celular e desktop, quando não há logo em imagem cadastrada)
const HEADER_TITLE = 'Nível Rio Taquari';

// A frase de baixo (tagline) fica com EXATAMENTE a largura do título acima (o espaçamento entre
// as letras é calculado a partir da medida das duas). Usado no título mobile e no logo desktop.
function useFitTagline(tagline: string) {
  const titleRef = useRef<HTMLSpanElement>(null);
  const tagRef = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const fit = () => {
      const t = titleRef.current;
      const g = tagRef.current;
      if (!t || !g) return;
      g.style.letterSpacing = '0px';
      g.style.marginRight = '0px';
      const w0 = g.getBoundingClientRect().width;
      const w1 = t.getBoundingClientRect().width;
      const n = tagline.length;
      if (w1 <= 0 || w0 <= 0 || n < 2) return;
      const ls = (w1 - w0) / (n - 1);
      g.style.letterSpacing = `${ls}px`;
      g.style.marginRight = `${-ls}px`; // o espaço depois da última letra não conta na largura
    };
    fit();
    const ro = new ResizeObserver(fit);
    if (titleRef.current) ro.observe(titleRef.current);
    window.addEventListener('resize', fit);
    (document as any).fonts?.ready?.then(fit);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', fit);
    };
  }, [tagline]);

  return { titleRef, tagRef };
}

// Título do cabeçalho no celular: a frase de baixo tem EXATAMENTE a largura do nome (o espaçamento entre as letras é calculado a partir da medida)
const MobileTitle: React.FC<{ onClick: () => void }> = ({ onClick }) => {
  const { titleRef, tagRef } = useFitTagline(LOGO_TAGLINE);

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Ir para a página inicial"
      className="lg:hidden absolute left-1/2 -translate-x-1/2 max-[350px]:left-3 max-[350px]:translate-x-0 top-0 h-14 flex flex-col items-center max-[350px]:items-start justify-center leading-[1.05] cursor-pointer whitespace-nowrap"
    >
      <span ref={titleRef} className="text-[clamp(13px,4.6vw,20px)] font-extrabold tracking-[-0.01em] text-[#1B222B] dark:text-white uppercase">{HEADER_TITLE}</span>
      <span ref={tagRef} className="text-[clamp(7.5px,2.2vw,10px)] font-extrabold text-[#1F8FB8] dark:text-[#7CC3E6] uppercase">{LOGO_TAGLINE}</span>
    </button>
  );
};

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  setActiveTab,
  onOpenAdmin,
  theme = 'dark',
  onToggleTheme
}) => {
  const { settings } = useSiteSettings();
  const { isAdmin, isEditMode, setEditMode } = useVisualEditor();
  const [logoFailed, setLogoFailed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  // Logo desktop sem imagem cadastrada: a tagline fica com a largura do nome do site, igual ao título mobile
  const { titleRef: desktopTitleRef, tagRef: desktopTagRef } = useFitTagline(LOGO_TAGLINE);
  // Outro menu (estações ou inferior) foi usado: recolhe o menu superior
  useEffect(() => {
    const close = () => setMobileNavOpen(false);
    window.addEventListener('close-overlay-menus', close);
    window.addEventListener('close-top-nav', close);
    return () => {
      window.removeEventListener('close-overlay-menus', close);
      window.removeEventListener('close-top-nav', close);
    };
  }, []);

  const logoTimestamp = settings.updated_at ? new Date(settings.updated_at).getTime() : 1;

  return (
    <header className="sticky top-0 z-40 h-14 box-border bg-white dark:bg-[#2B333D] border-b border-[#E6E9ED] dark:border-[#3A434E] flex items-center gap-2 md:gap-4 px-[clamp(12px,3.5vw,64px)] lg:px-0 lg:gap-0 lg:grid lg:grid-cols-[minmax(260px,0.62fr)_minmax(0,1.6fr)_150px] font-[family-name:Figtree,system-ui,sans-serif] relative">

      {/* LOGO */}
      <button
        type="button"
        onClick={() => setActiveTab('inicio')}
        className="max-lg:hidden flex flex-col leading-[1.05] min-w-[70px] flex-1 md:flex-none md:shrink-0 text-left cursor-pointer lg:pl-[clamp(12px,3.5vw,64px)] lg:justify-self-start"
      >
        {settings.logo_url && !logoFailed ? (
          <img
            src={`${settings.logo_url}${settings.logo_url.includes('?') ? '&' : '?'}v=${logoTimestamp}`}
            alt={settings.site_name || HEADER_TITLE}
            className="h-8 max-w-[170px] object-contain brightness-0 dark:brightness-100"
            onError={() => setLogoFailed(true)}
          />
        ) : (
          <>
            <span ref={desktopTitleRef} className="text-[17px] font-extrabold tracking-[-0.01em] text-[#1B222B] dark:text-white uppercase whitespace-nowrap">
              {HEADER_TITLE}
            </span>
            <span ref={desktopTagRef} className="text-[8px] font-extrabold text-[#1F8FB8] dark:text-[#7CC3E6] uppercase whitespace-nowrap">
              {LOGO_TAGLINE}
            </span>
          </>
        )}
      </button>

      {/* CELULAR/TABLET: título no centro do cabeçalho (em telas muito estreitas, encostado à esquerda para não bater nos ícones) */}
      <MobileTitle onClick={() => setActiveTab('inicio')} />

      {/* MENU (telas largas: tudo em uma linha, sem cortar nada) */}
      <nav className="hidden lg:flex min-w-0 justify-center-safe items-center gap-0 xl:gap-0.5 overflow-x-auto no-scrollbar" aria-label="Menu principal">
        {NAV_ITEMS.map((item) => {
          const enabled = ENABLED_NAV_ITEMS.includes(item.id);
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => enabled && setActiveTab(item.id)}
              disabled={!enabled}
              aria-current={active ? 'page' : undefined}
              title={enabled ? undefined : 'Em breve'}
              className={`shrink-0 flex items-center gap-[4px] xl:gap-[5px] px-1 xl:px-1.5 py-1.5 rounded-[7px] text-[10px] xl:text-[11px] font-medium tracking-[0.02em] xl:tracking-[0.03em] whitespace-nowrap border ${
                active
                  ? 'text-[#1F6F95] bg-[#EAF6FB] border-[#A9D6EA] dark:text-[#7CC3E6] dark:bg-[#7CC3E6]/10 dark:border-[#7CC3E6]/40'
                  : enabled
                    ? 'text-[#3A434E] dark:text-[#D5D9DD] border-transparent hover:text-[#1F6F95] dark:hover:text-[#7CC3E6] cursor-pointer'
                    : 'text-[#A3AAB2] dark:text-[#6B737C] border-transparent cursor-not-allowed'
              }`}
            >
              {item.label}
              {item.caret && <span className="text-[9px]">⌄</span>}
            </button>
          );
        })}
      </nav>

      {/* PAINEL DO MENU (telas estreitas) */}
      {/* Sempre montado: o painel desliza da direita ao abrir e volta para a direita ao fechar */}
      {(
        <>
        {/* Toque fora do painel (na parte da esquerda) fecha o menu */}
        <button
          type="button"
          aria-label="Fechar menu"
          onClick={() => setMobileNavOpen(false)}
          tabIndex={mobileNavOpen ? 0 : -1}
          className={`lg:hidden fixed inset-x-0 bottom-0 top-14 bg-black/25 cursor-default transition-opacity duration-300 ${mobileNavOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
        />
        {/* Painel na lateral direita: a página continua visível à esquerda */}
        <nav
          id="mobile-nav-panel"
          aria-label="Menu principal"
          aria-hidden={!mobileNavOpen}
          className={`lg:hidden fixed right-0 top-14 bottom-0 w-[210px] bg-white dark:bg-[#1B222B] border-l border-[#E6E9ED] dark:border-[#3A434E] flex flex-col p-2 overflow-y-auto transition-[translate,visibility,box-shadow] duration-300 ease-out ${mobileNavOpen ? 'translate-x-0 shadow-[-10px_0_28px_rgba(0,0,0,0.35)]' : 'translate-x-full invisible'}`}
        >
          {NAV_ITEMS.map((item) => {
            const enabled = ENABLED_NAV_ITEMS.includes(item.id);
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (enabled) {
                    setActiveTab(item.id);
                    setMobileNavOpen(false);
                  }
                }}
                disabled={!enabled}
                aria-current={active ? 'page' : undefined}
                title={enabled ? undefined : 'Em breve'}
                className={`flex items-center gap-[5px] px-3 py-2.5 rounded-[7px] text-[13px] font-medium tracking-[0.03em] text-left ${
                  active
                    ? 'text-white bg-[#2B333D] dark:text-[#2B333D] dark:bg-white font-semibold'
                    : enabled
                      ? 'text-[#3A434E] dark:text-white hover:bg-[#F4F7F9] dark:hover:bg-[#232B35] cursor-pointer'
                      : 'text-[#A3AAB2] dark:text-[#6B737C] cursor-not-allowed'
                }`}
              >
                {item.label}
                {item.caret && <span className="text-[9px]">⌄</span>}
              </button>
            );
          })}
        </nav>
        </>
      )}

      {/* GATILHO DO MENU + AÇÕES */}
      <div className="flex items-center gap-1.5 sm:gap-2 lg:gap-3.5 shrink-0 ml-auto lg:ml-0 lg:justify-self-end lg:pr-[clamp(12px,3.5vw,64px)]">
        {/* GATILHO DO MENU (telas estreitas: nada fica escondido, vai para um painel) */}
        <button
          type="button"
          onClick={() => {
            // Abrir o menu superior recolhe o menu de estações
            if (!mobileNavOpen) window.dispatchEvent(new Event('close-overlay-menus'));
            setMobileNavOpen((open) => !open);
          }}
          aria-expanded={mobileNavOpen}
          aria-controls="mobile-nav-panel"
          aria-label={mobileNavOpen ? 'Fechar menu' : 'Abrir menu'}
          className="lg:hidden flex items-center justify-center w-8 h-8 sm:w-9 sm:h-9 rounded-lg border border-[#E6E9ED] dark:border-[#3A434E] text-[#3A434E] dark:text-white cursor-pointer"
        >
          {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
        </button>

        {isAdmin && (
          <button
            onClick={() => setEditMode(!isEditMode)}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer border ${
              isEditMode ? 'bg-[#1F6F95] text-white border-[#1F6F95]' : 'bg-[#EAF6FB] text-[#1F6F95] border-[#A9D6EA] dark:bg-[#7CC3E6]/10 dark:text-[#7CC3E6] dark:border-[#7CC3E6]/40'
            }`}
            title="Ativar modo de edição visual de componentes e dashboards"
          >
            <Pencil className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{isEditMode ? 'Sair da Edição' : 'Editar'}</span>
          </button>
        )}

        {/* Tema: o visitante escolhe entre escuro e claro (a escolha fica salva no navegador) */}
        <button
          type="button"
          onClick={onToggleTheme}
          title={theme === 'light' ? 'Mudar para o tema escuro' : 'Mudar para o tema claro'}
          aria-label={theme === 'light' ? 'Mudar para o tema escuro' : 'Mudar para o tema claro'}
          className="w-8 h-8 flex items-center justify-center text-[#1B222B] dark:text-white rounded-md cursor-pointer hover:bg-[#EEF0F3] dark:hover:bg-[#3A434E]"
        >
          {theme === 'light' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4 fill-current" />}
        </button>

        {onOpenAdmin && (
        <button
          onClick={onOpenAdmin}
          title="Entrar"
          aria-label="Área Administrativa"
          className="max-lg:w-8 w-9 h-[34px] rounded-lg border border-[#C7E3EF] bg-[#F3FAFD] dark:border-[#3A434E] dark:bg-[#343D48] flex items-center justify-center cursor-pointer"
        >
          <Lock className="w-4 h-4 text-[#2A7FA8] dark:text-[#7CC3E6]" />
        </button>
        )}
      </div>
    </header>
  );
};
