import React, { useEffect, useRef, useState } from 'react';
import { Bell, Lock, Menu, Moon, Pencil, Sun, X } from 'lucide-react';
import { OPEN_PUSH_PANEL_EVENT } from '../lib/pushAlerts';
import { ConnectionStatusType } from '../lib/supabase';
import { useVisualEditor } from '../context/VisualEditorContext';
import { CENTRO_ANALISES_ENABLED } from './homeTheme';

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
const ENABLED_NAV_ITEMS = ['inicio', ...(CENTRO_ANALISES_ENABLED ? ['centro-analises'] : []), 'historico', 'institucional', 'contato', 'sobre'];

// "Institucional" não é uma página: abre um submenu com estas duas
const INSTITUCIONAL_ITEMS = [
  { id: 'prefeituras', label: 'Prefeituras' },
  { id: 'defesa-civil', label: 'Defesa Civil' }
];

// Logo completa (nome do site + traço + "O Vale Bem Informado"), enviada pelo usuário. O texto do
// nome do site vem em branco na imagem original — inútil no cabeçalho de fundo branco do modo claro
// — então há uma segunda versão com esse texto em cor escura (#1B222B, mesma do título antigo) só
// pro modo claro; a original (texto branco) fica pro modo escuro.
const LOGO_ALT = 'Nível Rio Taquari — O Vale Bem Informado';
const LOGO_LIGHT_IMG = '/images/logo-full-light.png';
const LOGO_DARK_IMG = '/images/logo-full-dark.png';

// PREVIEW: nova logo (texto branco, fundo transparente). Fica sobre fundo escuro nos dois temas.
// PNG transparente: texto escuro no tema claro, texto branco no tema escuro.
const NEW_LOGO_ALT = 'Nível Rio Taquari — Monitoramento em tempo real';
// invert: logo sobre o bloco escuro do cabeçalho, que é escuro nos dois temas: sempre a versão de texto branco.
const Logo: React.FC<{ className?: string; invert?: boolean }> = ({ className, invert }) => (
  <>
    {!invert && <img src="/logo-nivel-rio-taquari-light-small.png" alt={NEW_LOGO_ALT} className={`${className} dark:hidden`} />}
    <img src="/logo-nivel-rio-taquari-small.png" alt={NEW_LOGO_ALT} className={`${className} ${invert ? '' : 'hidden dark:block'}`} />
  </>
);

// Título do cabeçalho no celular: logo única (nome do site + traço + tagline)
const MobileTitle: React.FC<{ onClick: () => void }> = ({ onClick }) => {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Ir para a página inicial"
      className="lg:hidden absolute left-1/2 -translate-x-1/2 max-[350px]:left-3 max-[350px]:translate-x-0 top-0 h-14 flex items-center justify-center cursor-pointer"
    >
      <span className="flex items-center h-10">
        <Logo className="h-8 w-auto" />
      </span>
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
  const { isAdmin, isEditMode, setEditMode } = useVisualEditor();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  // Submenu "Institucional": no computador abre solto abaixo do botão (fixo na tela, porque o menu rola na horizontal e cortaria); no celular expande dentro do painel
  const [instOpen, setInstOpen] = useState(false);
  const [instPos, setInstPos] = useState({ top: 0, left: 0 });
  const instBtnRef = useRef<HTMLButtonElement>(null);
  const instMenuRef = useRef<HTMLDivElement>(null);
  const [mobileInstOpen, setMobileInstOpen] = useState(false);
  const instActive = INSTITUCIONAL_ITEMS.some((i) => i.id === activeTab);
  useEffect(() => {
    if (!instOpen) return;
    const close = () => setInstOpen(false);
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (instBtnRef.current?.contains(t) || instMenuRef.current?.contains(t)) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
    };
  }, [instOpen]);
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

  return (
    <header className={`sticky top-0 z-40 h-14 box-border bg-white dark:bg-[#1B222B] border-b border-[#E6E9ED] dark:border-[#3A434E] flex items-center gap-2 md:gap-4 px-[clamp(12px,3.5vw,64px)] lg:px-0 lg:gap-0 lg:grid lg:grid-cols-[minmax(260px,0.62fr)_minmax(0,1.6fr)_150px] font-[family-name:Figtree,system-ui,sans-serif] relative`}>

      {/* LOGO */}
      <button
        type="button"
        onClick={() => setActiveTab('inicio')}
        className="max-lg:hidden flex items-center min-w-[70px] flex-1 md:flex-none md:shrink-0 cursor-pointer lg:justify-center lg:justify-self-stretch lg:self-stretch lg:-mb-px lg:border-b lg:border-[#E6E9ED] lg:bg-white dark:lg:border-[#2B333D] dark:lg:bg-[#1B222B]"
      >
        <Logo className="h-10 w-auto" />
      </button>

      {/* CELULAR/TABLET: título no centro do cabeçalho (em telas muito estreitas, encostado à esquerda para não bater nos ícones) */}
      <MobileTitle onClick={() => setActiveTab('inicio')} />

      {/* MENU (telas largas: tudo em uma linha, sem cortar nada) */}
      <nav className="hidden lg:flex min-w-0 justify-center-safe items-center gap-0 xl:gap-0.5 overflow-x-auto no-scrollbar" aria-label="Menu principal">
        {NAV_ITEMS.map((item) => {
          const enabled = ENABLED_NAV_ITEMS.includes(item.id) || (item.id === 'alertas' && (isAdmin || import.meta.env.DEV));
          const isInst = item.id === 'institucional';
          const active = isInst ? instActive || instOpen : activeTab === item.id;
          return (
            <button
              key={item.id}
              ref={isInst ? instBtnRef : undefined}
              type="button"
              onClick={() => {
                if (!enabled) return;
                if (!isInst) return setActiveTab(item.id);
                const r = instBtnRef.current?.getBoundingClientRect();
                if (r) setInstPos({ top: r.bottom + 4, left: r.left });
                setInstOpen((o) => !o);
              }}
              aria-expanded={isInst ? instOpen : undefined}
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

      {instOpen && (
        <div
          ref={instMenuRef}
          style={{ top: instPos.top, left: instPos.left }}
          className="max-lg:hidden fixed z-50 min-w-[170px] rounded-[10px] bg-white dark:bg-[#1B222B] border border-[#E6E9ED] dark:border-[#3A434E] shadow-[0_10px_28px_rgba(0,0,0,0.25)] p-1.5 flex flex-col font-[family-name:Figtree,system-ui,sans-serif]"
        >
          {INSTITUCIONAL_ITEMS.map((sub) => (
            <button
              key={sub.id}
              type="button"
              aria-current={activeTab === sub.id ? 'page' : undefined}
              onClick={() => {
                setActiveTab(sub.id);
                setInstOpen(false);
              }}
              className={`px-3 py-2 rounded-[7px] text-[12px] font-medium text-left cursor-pointer ${
                activeTab === sub.id
                  ? 'text-[#1F6F95] bg-[#EAF6FB] dark:text-[#7CC3E6] dark:bg-[#7CC3E6]/10 font-semibold'
                  : 'text-[#3A434E] dark:text-[#D5D9DD] hover:bg-[#F4F7F9] dark:hover:bg-[#232B35]'
              }`}
            >
              {sub.label}
            </button>
          ))}
        </div>
      )}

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
            const enabled = ENABLED_NAV_ITEMS.includes(item.id) || (item.id === 'alertas' && (isAdmin || import.meta.env.DEV));
            const isInst = item.id === 'institucional';
            const active = isInst ? instActive : activeTab === item.id;
            return (
              <React.Fragment key={item.id}>
              <button
                type="button"
                aria-expanded={isInst ? mobileInstOpen || instActive : undefined}
                onClick={() => {
                  if (!enabled) return;
                  if (isInst) return setMobileInstOpen((o) => !o);
                  setActiveTab(item.id);
                  setMobileNavOpen(false);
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
              {isInst && (mobileInstOpen || instActive) &&
                INSTITUCIONAL_ITEMS.map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    aria-current={activeTab === sub.id ? 'page' : undefined}
                    onClick={() => {
                      setActiveTab(sub.id);
                      setMobileNavOpen(false);
                    }}
                    className={`pl-7 pr-3 py-2.5 rounded-[7px] text-[13px] font-medium text-left cursor-pointer ${
                      activeTab === sub.id
                        ? 'text-white bg-[#2B333D] dark:text-[#2B333D] dark:bg-white font-semibold'
                        : 'text-[#3A434E] dark:text-white hover:bg-[#F4F7F9] dark:hover:bg-[#232B35]'
                    }`}
                  >
                    {sub.label}
                  </button>
                ))}
              </React.Fragment>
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

        {/* Avisos no celular (sem cadastro): abre o painel para escolher cidade e tipos de aviso */}
        <button
          type="button"
          onClick={() => window.dispatchEvent(new Event(OPEN_PUSH_PANEL_EVENT))}
          title="Avisos no celular"
          aria-label="Avisos no celular"
          className="w-8 h-8 flex items-center justify-center text-[#1B222B] dark:text-white rounded-md cursor-pointer hover:bg-[#EEF0F3] dark:hover:bg-[#3A434E]"
        >
          <Bell className="w-4 h-4" />
        </button>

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
