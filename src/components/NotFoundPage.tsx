import React, { useEffect } from 'react';
import { Home } from 'lucide-react';
import { HOME_FONT } from './homeTheme';

interface NotFoundPageProps {
  onGoHome: () => void;
}

export const NotFoundPage: React.FC<NotFoundPageProps> = ({ onGoHome }) => {
  // O servidor responde 200 para qualquer endereço do site; o noindex evita que o Google guarde páginas inexistentes
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex';
    document.head.appendChild(meta);
    return () => {
      meta.remove();
    };
  }, []);

  return (
    <div className={`${HOME_FONT} min-h-[calc(100vh-56px-120px)] flex items-center justify-center px-6 py-16 bg-[var(--hm-b)] text-[var(--hm-text)]`}>
      <div className="w-full max-w-[420px] flex flex-col items-center text-center gap-3">
        <div className="text-[96px] leading-none font-black tracking-[-0.04em] text-[var(--hm-muted)]">404</div>
        <h1 className="m-0 text-[26px] font-black tracking-[-0.02em] leading-tight">Página não encontrada</h1>
        <p className="m-0 text-[15px] leading-relaxed text-[var(--hm-soft)]">
          O endereço que você abriu não existe ou foi alterado. Volte ao início para acompanhar o nível dos rios.
        </p>
        <button
          type="button"
          onClick={onGoHome}
          className="mt-4 inline-flex items-center justify-center gap-2 px-5 py-3 rounded-[10px] bg-[var(--hm-sel-bg)] text-[var(--hm-sel-text)] text-[15px] font-bold cursor-pointer"
        >
          <Home className="w-5 h-5" /> Voltar ao início
        </button>
      </div>
    </div>
  );
};
