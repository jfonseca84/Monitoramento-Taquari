import React from 'react';
import { BarChart3, Home, Info, MapPin, Phone } from 'lucide-react';

interface HomeBottomNavProps {
  activeTab: string;
  onNavigate: (tab: string) => void;
}

// Menu inferior do celular e do tablet (abaixo de lg) nas páginas Início e Histórico, no mesmo estilo do menu da aba Sobre
export const HomeBottomNav: React.FC<HomeBottomNavProps> = ({ activeTab, onNavigate }) => {
  const items: { id: string; label: string; Icon: React.ComponentType<{ className?: string }>; on: boolean; onClick: () => void }[] = [
    {
      id: 'inicio',
      label: 'Início',
      Icon: Home,
      on: activeTab === 'inicio',
      onClick: () => {
        onNavigate('inicio');
        if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    {
      id: 'estacoes',
      label: 'Estações',
      Icon: MapPin,
      on: false,
      // Abre o menu de estações (painel da direita) que já existe na página
      onClick: () => window.dispatchEvent(new Event('toggle-station-menu'))
    },
    { id: 'dados', label: 'Dados', Icon: BarChart3, on: activeTab === 'historico', onClick: () => onNavigate('historico') },
    { id: 'sobre', label: 'Sobre', Icon: Info, on: false, onClick: () => onNavigate('sobre') },
    { id: 'contato', label: 'Contato', Icon: Phone, on: false, onClick: () => onNavigate('contato') }
  ];

  return (
    <nav
      aria-label="Menu inferior"
      className="lg:hidden fixed bottom-0 inset-x-0 z-[35] flex justify-evenly px-1 bg-[var(--hm-side)] text-[var(--hm-text)] pb-[env(safe-area-inset-bottom)] shadow-[0_-10px_28px_rgba(0,0,0,0.4)] border-t border-[var(--hm-line)] font-[family-name:Figtree,system-ui,sans-serif]"
    >
      {items.map(({ id, label, Icon, on, onClick }) => (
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
          className={`flex-none px-1.5 sm:px-3 flex flex-col items-center justify-center gap-1.5 cursor-pointer h-[62px] ${on ? '' : 'text-[var(--hm-text)] hover:bg-[var(--hm-hover)]'}`}
        >
          <Icon className="w-6 h-6 shrink-0" />
          <span className="text-[clamp(9.5px,2.6vw,11px)] font-extrabold whitespace-nowrap leading-none">{label}</span>
        </button>
      ))}
    </nav>
  );
};
