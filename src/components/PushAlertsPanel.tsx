import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, BellOff, CheckCircle2, Loader2, X } from 'lucide-react';
import { City } from '../types';
import { BASIN_STATIONS } from './homeTheme';
import { disablePush, enablePush, getPushStatus, isStandalone, markPushAsked, markPushPromptSeen, OPEN_PUSH_PANEL_EVENT, pushAskedRecently, pushPromptOutdated, PushPrefs, PushStatus, PushTopic, readPrefs } from '../lib/pushAlerts';

// Mesmo degradê "vivo" dos cartões do Centro de Análises (ui.tsx VIVID), em azul escuro, com texto branco
const PANEL_BLUE = '#1F4E7A';
const PANEL_STYLE: React.CSSProperties = {
  background: `linear-gradient(135deg, color-mix(in srgb, ${PANEL_BLUE} 88%, #fff) 0%, color-mix(in srgb, ${PANEL_BLUE} 78%, #000) 100%)`,
  borderColor: `color-mix(in srgb, ${PANEL_BLUE} 70%, #fff)`
};

interface PushAlertsPanelProps {
  cities: City[];
  selectedCity: City | null;
}

// Painel "Avisos no celular": aberto pelo sino do cabeçalho. Sem cadastro: a pessoa escolhe a cidade e os tipos de aviso.
export const PushAlertsPanel: React.FC<PushAlertsPanelProps> = ({ cities, selectedCity }) => {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<PushStatus>('off');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [doneMsg, setDoneMsg] = useState<string | null>(null); // confirmação curta antes de fechar sozinho
  const [auto, setAuto] = useState(false); // aberto sozinho (convite dentro do aplicativo instalado)
  const [review, setReview] = useState(false); // aberto sozinho para quem já tem os avisos ligados conferir as opções
  const [city, setCity] = useState('lajeado');
  const [topics, setTopics] = useState<PushTopic[]>(['rio', 'chuva']);

  // Cidades com régua de rio, na ordem do menu lateral
  const options = useMemo(() => {
    const order = [...BASIN_STATIONS.taquari, ...BASIN_STATIONS.guaiba];
    return cities.filter((c) => order.includes(c.slug)).sort((a, b) => order.indexOf(a.slug) - order.indexOf(b.slug));
  }, [cities]);

  const refresh = useCallback(async () => {
    setStatus(await getPushStatus());
  }, []);

  useEffect(() => {
    const onOpen = (e: Event) => {
      setAuto(!!(e as CustomEvent).detail?.auto);
      setReview(!!(e as CustomEvent).detail?.review);
      const saved = readPrefs();
      const initial = saved?.city || (selectedCity && options.some((c) => c.slug === selectedCity.slug) ? selectedCity.slug : 'lajeado');
      setCity(initial);
      setTopics(saved?.topics?.length ? saved.topics : ['rio', 'chuva']);
      setMessage(null);
      setDoneMsg(null);
      setOpen(true);
      refresh();
    };
    window.addEventListener(OPEN_PUSH_PANEL_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_PUSH_PANEL_EVENT, onOpen);
  }, [options, selectedCity, refresh]);

  if (!open) return null;

  const close = () => {
    // Convite automático dispensado sem ativar: não pergunta de novo por 14 dias
    if (auto && status !== 'on') markPushAsked();
    setOpen(false);
  };
  const toggle = (t: PushTopic) => setTopics((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]));
  const cityName = options.find((c) => c.slug === city)?.name || city;

  // Mostra a confirmação e fecha o painel sozinho (sem marcar como dispensado: a pessoa ativou)
  const finish = (msg: string) => {
    setDoneMsg(msg);
    window.setTimeout(() => { setOpen(false); setDoneMsg(null); }, 1800);
  };

  const activate = async () => {
    if (!topics.length) { setMessage('Escolha ao menos um tipo de aviso.'); return; }
    setBusy(true);
    setMessage(null);
    const prefs: PushPrefs = { city, topics };
    const r = await enablePush(prefs);
    setBusy(false);
    if (r === 'ok') {
      await refresh();
      finish(`Avisos ativados para ${cityName}`);
      return;
    }
    await refresh();
    setMessage(
      r === 'denied' ? 'Você não permitiu os avisos. Para liberar, use as configurações de notificação do navegador para este site.'
      : r === 'needs-install' ? 'No iPhone, primeiro adicione o site à Tela de Início (Compartilhar → Adicionar à Tela de Início) e abra por lá.'
      : r === 'unsupported' ? 'Este navegador não recebe avisos. Tente o Chrome (Android) ou o Safari instalado na Tela de Início (iPhone).'
      : r === 'server-off' ? 'Os avisos ainda estão sendo ativados no servidor. Tente de novo mais tarde.'
      : r === 'permission-timeout' ? 'O navegador não mostrou o pedido de permissão. Clique no ícone de sino ou de cadeado na barra da janela e permita as notificações, depois toque em Ativar avisos de novo. Se não aparecer, abra o site no Chrome e ative por lá.'
      : r === 'sw-timeout' ? 'O serviço de avisos ainda não iniciou neste navegador. Feche e abra o aplicativo de novo e tente outra vez.'
      : r === 'push-error' ? 'Este navegador não conseguiu se conectar ao serviço de notificações (o Chrome precisa de internet e do serviço do Google). Tente no Chrome comum ou em outra rede.'
      : 'Não foi possível ativar agora. Tente novamente.'
    );
  };

  const deactivate = async () => {
    setBusy(true);
    await disablePush();
    setBusy(false);
    setMessage(null);
    await refresh();
    finish('Avisos desativados');
  };

  const blocked = status === 'unsupported' || status === 'needs-install' || status === 'denied';
  const on = status === 'on';

  return (
    <div className="fixed inset-0 z-[85] flex items-center justify-center p-5 font-[family-name:Figtree,system-ui,sans-serif]" role="dialog" aria-modal="true" aria-label="Avisos no celular">
      <div className="absolute inset-0 bg-black/70" onClick={close} aria-hidden="true" />
      <div className="relative w-full max-w-[360px] rounded-2xl border px-5 py-5 text-white shadow-2xl" style={PANEL_STYLE}>
        <button type="button" onClick={close} aria-label="Fechar" className="absolute right-2.5 top-2.5 cursor-pointer rounded-md p-1.5 text-[#D6E8F5] hover:bg-[#2D6396] hover:text-white">
          <X className="h-4 w-4" />
        </button>
        <div className="flex items-center gap-2.5">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/15 text-white">{on ? <Bell className="h-5 w-5" /> : <BellOff className="h-5 w-5" />}</span>
          <div className="min-w-0">
            <div className="text-[17px] font-extrabold leading-tight">Avisos no celular</div>
            <span className="mt-0.5 inline-block rounded-[4px] bg-[#3F9D63] px-1.5 py-px text-[10px] font-extrabold uppercase tracking-[0.04em]">Sem cadastro</span>
          </div>
        </div>

        {doneMsg && (
          <div role="status" className="mt-5 flex flex-col items-center gap-2 pb-2 text-center">
            <CheckCircle2 className="h-10 w-10 text-white" />
            <p className="m-0 text-[15px] font-bold">{doneMsg}</p>
          </div>
        )}

        {!doneMsg && blocked && (
          <p className="m-0 mt-4 text-[14px] leading-relaxed text-[#E3F0FA]">
            {status === 'needs-install' ? 'No iPhone, primeiro adicione o site à Tela de Início (Compartilhar → Adicionar à Tela de Início) e abra por lá. Depois volte aqui para ativar.'
              : status === 'denied' ? 'Os avisos estão bloqueados neste navegador. Para liberar, use as configurações de notificação do navegador para este site.'
              : 'Este navegador não recebe avisos. Tente o Chrome (Android) ou o Safari instalado na Tela de Início (iPhone).'}
          </p>
        )}

        {!doneMsg && !blocked && (
          <>
            <p className="m-0 mt-4 text-[13.5px] leading-relaxed text-[#E3F0FA]">
              {on && review ? <>Atualizamos os avisos. Confira o que você quer receber em <b className="notranslate" translate="no">{cityName}</b> e toque em “Salvar alterações”.</> : on ? <>Avisos ativos para <b className="notranslate" translate="no">{cityName}</b>. Você pode trocar a cidade ou os tipos abaixo.</> : auto ? 'Quer receber um aviso no celular quando o rio subir ou a chuva apertar? Não pedimos nome, e-mail nem WhatsApp.' : 'Receba uma notificação quando o rio subir ou a chuva apertar. Não pedimos nome, e-mail nem WhatsApp.'}
            </p>

            <label className="mt-4 block text-[12px] font-bold uppercase tracking-[0.05em] text-[#C9E0F2]" htmlFor="push-city">Cidade</label>
            <select
              id="push-city"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="mt-1 w-full cursor-pointer rounded-lg border border-white/25 bg-black/25 px-3 py-2.5 text-[15px] font-semibold text-white outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              {options.map((c) => (
                <option key={c.slug} value={c.slug}>{c.name}</option>
              ))}
            </select>

            <div role="group" aria-label="Tipos de aviso" className="mt-4 flex flex-col gap-2">
              {([
                ['rio', 'Rio passou de uma cota', 'Atenção, alerta ou inundação na cidade escolhida'],
                ['chuva', 'Chuva forte nas cabeceiras', 'Quando chover muito nas nascentes e afluentes da bacia']
              ] as [PushTopic, string, string][]).map(([t, title, sub]) => {
                const isOn = topics.includes(t);
                return (
                  <button
                    key={t}
                    type="button"
                    role="switch"
                    aria-checked={isOn}
                    onClick={() => toggle(t)}
                    className={`flex w-full cursor-pointer items-center gap-3 rounded-xl border px-3 py-3 text-left ${isOn ? 'border-white/60 bg-white/15' : 'border-white/20 bg-black/20'}`}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block text-[14.5px] font-bold leading-tight">{title}</span>
                      <span className="block text-[12.5px] leading-snug text-[#C9E0F2]">{sub}</span>
                    </span>
                    <span className="flex shrink-0 flex-col items-center gap-0.5">
                      <span className={`relative h-7 w-12 rounded-full transition-colors ${isOn ? 'bg-[#3F9D63]' : 'bg-white/25'}`}>
                        <span className={`absolute top-1 h-5 w-5 rounded-full bg-white transition-all ${isOn ? 'left-6' : 'left-1'}`} />
                      </span>
                      <span className="text-[10.5px] font-bold uppercase tracking-wide text-[#E3F0FA]">{isOn ? 'Ligado' : 'Desligado'}</span>
                    </span>
                  </button>
                );
              })}
              <p className="m-0 text-[12px] leading-snug text-[#C9E0F2]">{on ? 'Toque para ligar ou desligar cada aviso e depois em "Salvar alterações".' : 'Os dois avisos já vêm ligados: toque em "Ativar avisos". Desligue o que você não quiser.'}</p>
            </div>

            {message && <p role="alert" className="m-0 mt-3 text-[12.5px] leading-snug text-[#FFE08A]">{message}</p>}

            <div className="mt-5 flex flex-col gap-2">
              <button type="button" onClick={activate} disabled={busy} className="flex cursor-pointer items-center justify-center gap-2 rounded-lg bg-white px-4 py-3 text-sm font-extrabold text-[#163A5C] disabled:opacity-60">
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                {on ? 'Salvar alterações' : 'Ativar avisos'}
              </button>
              {!on && auto && (
                <button type="button" onClick={close} className="cursor-pointer rounded-lg px-4 py-2.5 text-sm font-semibold text-[#C9E0F2]">
                  Agora não
                </button>
              )}
              {on && (
                <button type="button" onClick={deactivate} disabled={busy} className="cursor-pointer rounded-lg px-4 py-2.5 text-sm font-semibold text-[#C9E0F2] disabled:opacity-60">
                  Desativar avisos
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};

const AUTO_KEY = 'nrt_push_auto'; // uma tentativa por abertura do aplicativo

// Dentro do aplicativo instalado, pergunta sozinho se a pessoa quer ativar os avisos (senão ninguém acharia o sino)
export const PushAutoPrompt: React.FC<{ enabled: boolean }> = ({ enabled }) => {
  useEffect(() => {
    if (!enabled || !isStandalone()) return;
    let tried = false;
    try { tried = sessionStorage.getItem(AUTO_KEY) === '1'; } catch { /* ignora */ }
    // Convite renovado (versão nova): vale mesmo para quem dispensou antes ou já tem os avisos ligados, uma única vez
    const forced = pushPromptOutdated();
    if (tried || (!forced && pushAskedRecently())) return;
    const t = window.setTimeout(async () => {
      // Não aparece por cima do aviso "Abrir na sua cidade?" nem do convite de instalação
      if (document.querySelector('[aria-label="Abrir na sua cidade"], [aria-label="Instalar o aplicativo Nível Taquari"]')) return;
      const status = await getPushStatus();
      if (status !== 'off' && !(forced && status === 'on')) return;
      try { sessionStorage.setItem(AUTO_KEY, '1'); } catch { /* ignora */ }
      markPushPromptSeen();
      window.dispatchEvent(new CustomEvent(OPEN_PUSH_PANEL_EVENT, { detail: { auto: true, review: status === 'on' } }));
    }, 5000);
    return () => window.clearTimeout(t);
  }, [enabled]);
  return null;
};
