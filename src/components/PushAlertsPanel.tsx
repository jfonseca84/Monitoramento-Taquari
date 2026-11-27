import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, BellOff, Loader2, X } from 'lucide-react';
import { City } from '../types';
import { BASIN_STATIONS } from './homeTheme';
import { disablePush, enablePush, getPushStatus, OPEN_PUSH_PANEL_EVENT, PushPrefs, PushStatus, PushTopic, readPrefs } from '../lib/pushAlerts';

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
    const onOpen = () => {
      const saved = readPrefs();
      const initial = saved?.city || (selectedCity && options.some((c) => c.slug === selectedCity.slug) ? selectedCity.slug : 'lajeado');
      setCity(initial);
      setTopics(saved?.topics?.length ? saved.topics : ['rio', 'chuva']);
      setMessage(null);
      setOpen(true);
      refresh();
    };
    window.addEventListener(OPEN_PUSH_PANEL_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_PUSH_PANEL_EVENT, onOpen);
  }, [options, selectedCity, refresh]);

  if (!open) return null;

  const close = () => setOpen(false);
  const toggle = (t: PushTopic) => setTopics((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]));
  const cityName = options.find((c) => c.slug === city)?.name || city;

  const activate = async () => {
    if (!topics.length) { setMessage('Escolha ao menos um tipo de aviso.'); return; }
    setBusy(true);
    setMessage(null);
    const prefs: PushPrefs = { city, topics };
    const r = await enablePush(prefs);
    setBusy(false);
    if (r === 'ok') { setMessage(null); await refresh(); return; }
    await refresh();
    setMessage(
      r === 'denied' ? 'Você não permitiu os avisos. Para liberar, use as configurações de notificação do navegador para este site.'
      : r === 'needs-install' ? 'No iPhone, primeiro adicione o site à Tela de Início (Compartilhar → Adicionar à Tela de Início) e abra por lá.'
      : r === 'unsupported' ? 'Este navegador não recebe avisos. Tente o Chrome (Android) ou o Safari instalado na Tela de Início (iPhone).'
      : r === 'server-off' ? 'Os avisos ainda estão sendo ativados no servidor. Tente de novo mais tarde.'
      : 'Não foi possível ativar agora. Tente novamente.'
    );
  };

  const deactivate = async () => {
    setBusy(true);
    await disablePush();
    setBusy(false);
    setMessage(null);
    await refresh();
  };

  const blocked = status === 'unsupported' || status === 'needs-install' || status === 'denied';
  const on = status === 'on';

  return (
    <div className="fixed inset-0 z-[85] flex items-center justify-center p-5 font-[family-name:Figtree,system-ui,sans-serif]" role="dialog" aria-modal="true" aria-label="Avisos no celular">
      <div className="absolute inset-0 bg-black/70" onClick={close} aria-hidden="true" />
      <div className="relative w-full max-w-[360px] rounded-2xl border border-[#3A434E] bg-[#2B333D] px-5 py-5 text-white shadow-2xl">
        <button type="button" onClick={close} aria-label="Fechar" className="absolute right-2.5 top-2.5 cursor-pointer rounded-md p-1.5 text-[#B4B9BF] hover:bg-[#3A434E] hover:text-white">
          <X className="h-4 w-4" />
        </button>
        <div className="flex items-center gap-2.5">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#343D48] text-[#7CC3E6]">{on ? <Bell className="h-5 w-5" /> : <BellOff className="h-5 w-5" />}</span>
          <div className="min-w-0">
            <div className="text-[17px] font-extrabold leading-tight">Avisos no celular</div>
            <span className="mt-0.5 inline-block rounded-[4px] bg-[#3F9D63] px-1.5 py-px text-[10px] font-extrabold uppercase tracking-[0.04em]">Sem cadastro</span>
          </div>
        </div>

        {blocked && (
          <p className="m-0 mt-4 text-[14px] leading-relaxed text-[#D5D9DD]">
            {status === 'needs-install' ? 'No iPhone, primeiro adicione o site à Tela de Início (Compartilhar → Adicionar à Tela de Início) e abra por lá. Depois volte aqui para ativar.'
              : status === 'denied' ? 'Os avisos estão bloqueados neste navegador. Para liberar, use as configurações de notificação do navegador para este site.'
              : 'Este navegador não recebe avisos. Tente o Chrome (Android) ou o Safari instalado na Tela de Início (iPhone).'}
          </p>
        )}

        {!blocked && (
          <>
            <p className="m-0 mt-4 text-[13.5px] leading-relaxed text-[#D5D9DD]">
              {on ? <>Avisos ativos para <b className="notranslate" translate="no">{cityName}</b>. Você pode trocar a cidade ou os tipos abaixo.</> : 'Receba uma notificação quando o rio subir ou a chuva apertar. Não pedimos nome, e-mail nem WhatsApp.'}
            </p>

            <label className="mt-4 block text-[12px] font-bold uppercase tracking-[0.05em] text-[#B4B9BF]" htmlFor="push-city">Cidade</label>
            <select
              id="push-city"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="mt-1 w-full cursor-pointer rounded-lg border border-[#3A434E] bg-[#343D48] px-3 py-2.5 text-[15px] font-semibold text-white outline-none focus-visible:ring-2 focus-visible:ring-[#7CC3E6]"
            >
              {options.map((c) => (
                <option key={c.slug} value={c.slug}>{c.name}</option>
              ))}
            </select>

            <div className="mt-4 flex flex-col gap-2.5">
              {([
                ['rio', 'Rio passou de uma cota', 'Atenção, alerta ou inundação na cidade escolhida'],
                ['chuva', 'Chuva forte nas cabeceiras', 'Quando chover muito nas nascentes e afluentes da bacia']
              ] as [PushTopic, string, string][]).map(([t, title, sub]) => (
                <label key={t} className="flex cursor-pointer items-start gap-2.5">
                  <input type="checkbox" checked={topics.includes(t)} onChange={() => toggle(t)} className="mt-1 h-4 w-4 shrink-0 cursor-pointer accent-[#7CC3E6]" />
                  <span className="min-w-0">
                    <span className="block text-[14.5px] font-bold leading-tight">{title}</span>
                    <span className="block text-[12.5px] leading-snug text-[#B4B9BF]">{sub}</span>
                  </span>
                </label>
              ))}
            </div>

            {message && <p role="alert" className="m-0 mt-3 text-[12.5px] leading-snug text-[#F0A43C]">{message}</p>}

            <div className="mt-5 flex flex-col gap-2">
              <button type="button" onClick={activate} disabled={busy} className="flex cursor-pointer items-center justify-center gap-2 rounded-lg bg-white px-4 py-3 text-sm font-extrabold text-[#2B333D] disabled:opacity-60">
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                {on ? 'Salvar alterações' : 'Ativar avisos'}
              </button>
              {on && (
                <button type="button" onClick={deactivate} disabled={busy} className="cursor-pointer rounded-lg px-4 py-2.5 text-sm font-semibold text-[#B4B9BF] disabled:opacity-60">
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
