import React, { useEffect, useState } from 'react';
import { BarChart3, Home, LifeBuoy, MapPin, Phone } from 'lucide-react';
import { OPEN_HELP_PANEL_EVENT } from './HelpRequestPanel';

interface HomeBottomNavProps {
  activeTab: string;
  onNavigate: (tab: string) => void;
}

// Menu inferior do celular e do tablet (abaixo de lg) nas páginas Início e Histórico, no mesmo estilo do menu da aba Sobre
export const HomeBottomNav: React.FC<HomeBottomNavProps> = ({ activeTab, onNavigate }) => {
  // Painel de estações aberto: o botão "Estações" fica selecionado (branco) e os demais não
  const [stationsOpen, setStationsOpen] = useState(false);
  useEffect(() => {
    const onState = (e: Event) => setStationsOpen(!!(e as CustomEvent<boolean>).detail);
    window.addEventListener('station-menu-state', onState);
    return () => window.removeEventListener('station-menu-state', onState);
  }, []);

  const items: { id: string; label: string; Icon: React.ComponentType<{ className?: string }>; on: boolean; onClick: () => void }[] = [
    {
      id: 'inicio',
      label: 'Início',
      Icon: Home,
      on: activeTab === 'inicio' && !stationsOpen,
      onClick: () => {
        onNavigate('inicio');
        if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    {
      id: 'estacoes',
      label: 'Estações',
      Icon: MapPin,
      on: stationsOpen,
      // Abre o menu de estações (painel da direita) que já existe na página. Sobe a página ao
      // topo antes: o painel é fixo na tela (independe da rolagem), mas se o usuário abrir com a
      // página rolada lá embaixo, o restante da tela (atrás do painel) fica com o conteúdo de
      // onde ele estava — parecendo que "não abriu nada" no lugar certo.
      onClick: () => {
        window.scrollTo({ top: 0, behavior: 'smooth' });
        window.dispatchEvent(new Event('toggle-station-menu'));
      }
    },
    { id: 'dados', label: 'Dados', Icon: BarChart3, on: activeTab === 'historico' && !stationsOpen, onClick: () => onNavigate('historico') },
    { id: 'contato', label: 'Contato', Icon: Phone, on: false, onClick: () => onNavigate('contato') },
    // Pedir ajuda: abre o painel com os números oficiais e o formulário para a equipe
    { id: 'ajuda', label: 'Ajuda', Icon: LifeBuoy, on: false, onClick: () => window.dispatchEvent(new Event(OPEN_HELP_PANEL_EVENT)) }
  ];

  const renderBtn = ({ id, label, Icon, on, onClick }: (typeof items)[number]) => (
    <button
      key={id}
      type="button"
      aria-current={on ? 'page' : undefined}
      onClick={() => {
        // Qualquer toque no menu inferior recolhe os menus abertos (superior e estações); "Estações" abre o seu logo em seguida
        // ("Estações" só recolhe o menu superior: ela mesma abre e fecha no mesmo botão)
        window.dispatchEvent(new Event(id === 'estacoes' ? 'close-top-nav' : 'close-overlay-menus'));
        onClick();
      }}
      style={on ? { backgroundColor: 'var(--hm-sel-bg)', color: 'var(--hm-sel-text)' } : undefined}
      className={`flex-1 min-w-0 px-1.5 sm:px-3 flex flex-col items-center justify-center gap-1.5 cursor-pointer h-[62px] ${on ? '' : id === 'ajuda' ? 'text-[#FF7A6B] hover:bg-[var(--hm-hover)]' : 'text-[var(--hm-text)] hover:bg-[var(--hm-hover)]'}`}
    >
      <Icon className="w-6 h-6 shrink-0" />
      <span className="text-[clamp(9.5px,2.6vw,11px)] font-extrabold whitespace-nowrap leading-none">{label}</span>
    </button>
  );

  return (
    <nav
      aria-label="Menu inferior"
      className={`lg:hidden fixed bottom-0 inset-x-0 z-[35] flex px-1 bg-[var(--hm-side)] text-[var(--hm-text)] pb-[env(safe-area-inset-bottom)] shadow-[0_-10px_28px_rgba(0,0,0,0.4)] border-t border-[var(--hm-line)] font-[family-name:Figtree,system-ui,sans-serif]`}
    >
      {items.map(renderBtn)}
    </nav>
  );
};
