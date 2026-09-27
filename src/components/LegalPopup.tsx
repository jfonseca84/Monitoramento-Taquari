import React, { useEffect, useRef, useState } from 'react';
import { Check, X } from 'lucide-react';

interface LegalPopupProps {
  open: boolean;
  onClose: () => void;
  title: string;
  updatedAt: string;
  children: React.ReactNode;
  // Termos de Uso: só libera "Aceitar" quando o usuário rolar até o fim; Privacidade não exige aceite
  requireAccept?: boolean;
  onAccept?: () => void;
  accepted?: boolean;
}

const STORAGE_KEY = 'nrt_terms_accepted';
export const readTermsAccepted = (): boolean => {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
};
export const writeTermsAccepted = () => {
  try {
    localStorage.setItem(STORAGE_KEY, '1');
  } catch {
    /* sem armazenamento: pede de novo na próxima visita */
  }
};

// Pop-up de Termos de Uso / Privacidade, centralizado, no mesmo estilo dos demais pop-ups do site (fundo escuro,
// cartão central, botão de fechar sempre no meio, embaixo). Rola por dentro; nos Termos, "Aceitar" só libera no fim.
export const LegalPopup: React.FC<LegalPopupProps> = ({ open, onClose, title, updatedAt, children, requireAccept, onAccept, accepted }) => {
  const [scrolledToEnd, setScrolledToEnd] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    closeRef.current?.focus();
    setScrolledToEnd(false);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !requireAccept) return;
    const check = () => {
      const el = bodyRef.current;
      if (!el) return;
      // Chegou perto do fim (2 px de folga para arredondamentos), ou o conteúdo já cabe todo na tela
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) setScrolledToEnd(true);
    };
    check();
    const el = bodyRef.current;
    el?.addEventListener('scroll', check);
    window.addEventListener('resize', check);
    return () => {
      el?.removeEventListener('scroll', check);
      window.removeEventListener('resize', check);
    };
  }, [open, requireAccept]);

  if (!open) return null;

  const canAccept = requireAccept && (scrolledToEnd || accepted);

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-3 sm:p-6 font-[family-name:Figtree,system-ui,sans-serif]" role="dialog" aria-modal="true" aria-label={title}>
      <div className="absolute inset-0 bg-black/70" onClick={onClose} aria-hidden="true" />

      <div className="relative w-full max-w-[640px] max-h-[88vh] rounded-2xl bg-white text-[#1B222B] shadow-2xl overflow-hidden flex flex-col">
        <div className="shrink-0 px-6 pt-6 pb-4 border-b border-[#E6E9ED]">
          <h2 className="m-0 text-[22px] sm:text-[26px] font-black tracking-[-0.02em]">{title}</h2>
          <p className="m-0 mt-1 text-xs text-[#6B737C]">Atualizado em {updatedAt}</p>
        </div>

        <div ref={bodyRef} className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-6 py-5 pb-10">
          {children}
        </div>

        {/* Sombra em degradê no fim do texto, para sinalizar que ele continua */}
        <div aria-hidden="true" className="pointer-events-none -mt-10 h-10 bg-gradient-to-t from-white to-transparent" />

        <div className="shrink-0 flex flex-col items-center gap-2 px-6 pb-6 pt-1">
          {requireAccept && !accepted && (
            <button
              type="button"
              disabled={!canAccept}
              onClick={onAccept}
              className={`w-full max-w-[320px] rounded-lg px-4 py-3 text-sm font-extrabold flex items-center justify-center gap-2 transition-colors ${
                canAccept ? 'bg-[#2B333D] text-white cursor-pointer hover:bg-[#232B35]' : 'bg-[#E9ECEF] text-[#9AA4AE] cursor-not-allowed'
              }`}
            >
              <Check className="w-4 h-4" />
              {canAccept ? 'Aceitar os Termos de Uso' : 'Role até o fim para aceitar'}
            </button>
          )}
          {requireAccept && accepted && (
            <div className="flex items-center gap-1.5 text-sm font-bold text-[#2F8F5B]">
              <Check className="w-4 h-4" />
              Termos aceitos
            </div>
          )}
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="w-14 h-14 rounded-full bg-[#F3F5F7] text-[#1B222B] border border-[#E6E9ED] shadow-[0_4px_14px_rgba(0,0,0,0.12)] flex items-center justify-center cursor-pointer hover:bg-[#E9ECEF]"
          >
            <X className="w-6 h-6" strokeWidth={2.5} />
          </button>
        </div>
      </div>
    </div>
  );
};
