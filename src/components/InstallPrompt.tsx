import React, { useEffect, useState } from 'react';
import { Share, X } from 'lucide-react';
import { pingApp } from '../lib/appPing';

// Convite para instalar o site como aplicativo na tela inicial (só celular e tablet).
//  - Android / Chrome: botão "Instalar" que abre o aviso do próprio navegador.
//  - iPhone / iPad: o iOS não deixa instalar por botão; mostramos o passo a passo (Compartilhar → Adicionar à Tela de Início).
// Some depois que a pessoa dispensa (30 dias), instala, ou se o site já está aberto como aplicativo.

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISS_KEY = 'nrt_install_dismissed'; // hora em que a pessoa dispensou o convite
const DISMISS_DAYS = 30;
const SHOW_DELAY_MS = 12_000; // dá tempo de a pessoa ver o nível antes do convite (e de outros avisos da página fecharem)

// O navegador dispara este evento cedo; guarda aqui assim que o arquivo é carregado, antes do convite aparecer na tela
let deferred: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as BeforeInstallPromptEvent;
    listeners.forEach((fn) => fn());
  });
  window.addEventListener('appinstalled', () => {
    pingApp('installed'); // conta a instalação (sem dados pessoais)
    deferred = null;
    try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch { /* ignora */ }
    listeners.forEach((fn) => fn());
  });
}

const isStandalone = (): boolean =>
  typeof window !== 'undefined' &&
  (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true);

const isIos = (): boolean => {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  // iPadOS recente se apresenta como Mac, mas com tela de toque
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && (navigator as any).maxTouchPoints > 1);
};

const recentlyDismissed = (): boolean => {
  try {
    const t = Number(localStorage.getItem(DISMISS_KEY));
    return Number.isFinite(t) && t > 0 && Date.now() - t < DISMISS_DAYS * 24 * 3600 * 1000;
  } catch {
    return false;
  }
};

export const InstallPrompt: React.FC<{ enabled: boolean }> = ({ enabled }) => {
  const [ready, setReady] = useState(false); // passou o tempo de espera
  const [, force] = useState(0);
  const [closed, setClosed] = useState(false);

  useEffect(() => {
    const fn = () => force((n) => n + 1);
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const t = window.setTimeout(() => setReady(true), SHOW_DELAY_MS);
    return () => window.clearTimeout(t);
  }, [enabled]);

  if (!enabled || !ready || closed) return null;
  if (typeof window === 'undefined' || !window.matchMedia('(max-width: 1023px)').matches) return null;
  if (isStandalone() || recentlyDismissed()) return null;
  // Não aparece por cima do aviso "Abrir na sua cidade?"
  if (document.querySelector('[aria-label="Abrir na sua cidade"]')) return null;

  const ios = isIos();
  if (!deferred && !ios) return null; // sem suporte a instalação neste navegador: não mostra nada

  const dismiss = () => {
    try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch { /* ignora */ }
    setClosed(true);
  };

  const install = async () => {
    if (!deferred) return;
    const ev = deferred;
    deferred = null;
    try {
      await ev.prompt();
      const choice = await ev.userChoice;
      if (choice.outcome === 'dismissed') dismiss();
      else setClosed(true);
    } catch {
      setClosed(true);
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Instalar o aplicativo Nível Taquari"
      className="lg:hidden fixed inset-x-3 z-[70] rounded-2xl border border-[#3A434E] bg-[#2B333D] px-3.5 py-3 text-white shadow-2xl font-[family-name:Figtree,system-ui,sans-serif]"
      style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 76px)' }}
    >
      <div className="flex items-start gap-3">
        <img src="/icon-192.png" alt="" width={44} height={44} className="mt-0.5 h-11 w-11 shrink-0 rounded-xl bg-[#343D48] p-1" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-[15px] font-extrabold leading-tight">Instale o Nível Taquari</span>
            <span className="rounded-[4px] bg-[#3F9D63] px-1.5 py-px text-[10px] font-extrabold uppercase tracking-[0.04em] text-white">Sem cadastro</span>
          </div>
          {ios && !deferred ? (
            <p className="m-0 mt-1 text-[12.5px] leading-snug text-[#D5D9DD]">
              Toque em <Share className="inline h-[14px] w-[14px] -translate-y-px" aria-label="Compartilhar" /> <b>Compartilhar</b> e depois em <b>“Adicionar à Tela de Início”</b>.
            </p>
          ) : (
            <p className="m-0 mt-1 text-[12.5px] leading-snug text-[#D5D9DD]">O nível do rio Taquari agora na palma da sua mão, direto na tela inicial do seu celular.</p>
          )}
        </div>
        <button type="button" onClick={dismiss} aria-label="Fechar convite" className="-mr-1 -mt-1 shrink-0 cursor-pointer rounded-md p-1.5 text-[#B4B9BF] hover:bg-[#3A434E] hover:text-white">
          <X className="h-4 w-4" />
        </button>
      </div>
      {deferred && (
        <div className="mt-3 flex gap-2">
          <button type="button" onClick={install} className="flex-1 cursor-pointer rounded-lg bg-white px-4 py-2.5 text-sm font-extrabold text-[#2B333D]">
            Instalar
          </button>
          <button type="button" onClick={dismiss} className="cursor-pointer rounded-lg px-4 py-2.5 text-sm font-semibold text-[#B4B9BF]">
            Agora não
          </button>
        </div>
      )}
    </div>
  );
};
