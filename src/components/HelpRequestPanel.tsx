import React, { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, LocateFixed, LifeBuoy, Phone, X } from 'lucide-react';
import { City } from '../types';
import { getPosition } from '../lib/geoCity';

export const OPEN_HELP_PANEL_EVENT = 'open-help-panel';

interface HelpRequestPanelProps {
  selectedCity: City | null;
}

const CONTACT_KEY = 'nrt_help_contact'; // nome e WhatsApp lembrados só neste aparelho, para a próxima vez
const readContact = (): { name: string; whatsapp: string } => {
  try {
    const v = JSON.parse(localStorage.getItem(CONTACT_KEY) || 'null');
    if (v && typeof v.name === 'string' && typeof v.whatsapp === 'string') return v;
  } catch { /* ignora */ }
  return { name: '', whatsapp: '' };
};

// Mesmo degradê azul do painel de avisos
const PANEL_BLUE = '#1F4E7A';
const PANEL_STYLE: React.CSSProperties = {
  background: `linear-gradient(135deg, color-mix(in srgb, ${PANEL_BLUE} 88%, #fff) 0%, color-mix(in srgb, ${PANEL_BLUE} 78%, #000) 100%)`,
  borderColor: `color-mix(in srgb, ${PANEL_BLUE} 70%, #fff)`
};

const EMERGENCY: { n: string; label: string }[] = [
  { n: '199', label: 'Defesa Civil' },
  { n: '193', label: 'Bombeiros' },
  { n: '190', label: 'Polícia' }
];

const EmergencyButtons: React.FC = () => (
  <div className="grid grid-cols-3 gap-2">
    {EMERGENCY.map((e) => (
      <a key={e.n} href={`tel:${e.n}`} className="flex flex-col items-center justify-center gap-0.5 rounded-lg bg-white px-2 py-2.5 text-center text-[#8F1D12] no-underline">
        <span className="flex items-center gap-1 text-[20px] font-black leading-none"><Phone className="h-4 w-4" />{e.n}</span>
        <span className="text-[11px] font-bold leading-tight">{e.label}</span>
      </a>
    ))}
  </div>
);

// Painel "Pedir ajuda" (botão do menu inferior): números oficiais em destaque e formulário para a equipe entrar em contato pelo WhatsApp
export const HelpRequestPanel: React.FC<HelpRequestPanelProps> = ({ selectedCity }) => {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [message, setMessage] = useState('');
  const [address, setAddress] = useState('');
  const [pos, setPos] = useState<{ lat: number; lon: number; acc: number | null } | null>(null);
  const [locating, setLocating] = useState(false);
  const [locError, setLocError] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [website, setWebsite] = useState(''); // campo-isca: só robôs preenchem
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [protocol, setProtocol] = useState<string | null>(null);

  useEffect(() => {
    const onOpen = () => {
      const c = readContact();
      setName(c.name);
      setWhatsapp(c.whatsapp);
      setMessage('');
      setError(null);
      setProtocol(null);
      setOpen(true);
    };
    window.addEventListener(OPEN_HELP_PANEL_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_HELP_PANEL_EVENT, onOpen);
  }, []);

  if (!open) return null;

  const locate = async () => {
    setLocating(true);
    setLocError(null);
    try {
      const p = await getPosition();
      setPos({ lat: p.coords.latitude, lon: p.coords.longitude, acc: Number.isFinite(p.coords.accuracy) ? p.coords.accuracy : null });
    } catch (e: any) {
      setPos(null);
      setLocError(e && e.code === 1 ? 'Localização não liberada. Escreva a rua e o bairro abaixo.' : 'Não foi possível obter a localização. Escreva a rua e o bairro abaixo.');
    }
    setLocating(false);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (name.trim().length < 2) { setError('Informe seu nome.'); return; }
    if (whatsapp.replace(/\D/g, '').length < 10) { setError('Informe seu WhatsApp com DDD.'); return; }
    if (!pos && address.trim().length < 5) { setError('Compartilhe sua localização ou escreva a rua e o bairro.'); return; }
    if (!consent) { setError('Marque a caixa de concordância para enviar.'); return; }
    setBusy(true);
    try {
      const res = await fetch('/api/help/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name, whatsapp, message, address,
          latitude: pos?.lat, longitude: pos?.lon, accuracy: pos?.acc ?? undefined,
          city: selectedCity?.slug, consent, website
        })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.protocol) {
        try { localStorage.setItem(CONTACT_KEY, JSON.stringify({ name: name.trim(), whatsapp })); } catch { /* ignora */ }
        setProtocol(data.protocol);
      } else {
        setError(data?.error || 'Não foi possível enviar agora. Se for urgente, ligue 199 ou 193.');
      }
    } catch {
      setError('Sem conexão com o servidor. Se for urgente, ligue 199 ou 193.');
    }
    setBusy(false);
  };

  const inputCls = 'mt-1 w-full rounded-lg border border-white/25 bg-black/25 px-3 py-2.5 text-[15px] font-semibold text-white placeholder:text-white/45 outline-none focus-visible:ring-2 focus-visible:ring-white';
  const labelCls = 'mt-3 block text-[12px] font-bold uppercase tracking-[0.05em] text-[#C9E0F2]';

  return (
    <div className="fixed inset-0 z-[88] flex items-end justify-center sm:items-center sm:p-5 font-[family-name:Figtree,system-ui,sans-serif]" role="dialog" aria-modal="true" aria-label="Pedir ajuda">
      <div className="absolute inset-0 bg-black/70" onClick={() => setOpen(false)} aria-hidden="true" />
      <div className="relative max-h-[94vh] w-full max-w-[400px] overflow-y-auto rounded-t-2xl border px-5 py-5 text-white shadow-2xl sm:rounded-2xl" style={PANEL_STYLE}>
        <button type="button" onClick={() => setOpen(false)} aria-label="Fechar" className="absolute right-2.5 top-2.5 cursor-pointer rounded-md p-1.5 text-[#D6E8F5] hover:bg-[#2D6396] hover:text-white">
          <X className="h-4 w-4" />
        </button>
        <div className="flex items-center gap-2.5">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/15 text-white"><LifeBuoy className="h-5 w-5" /></span>
          <div className="text-[18px] font-extrabold leading-tight">Pedir ajuda</div>
        </div>

        <div className="mt-4 rounded-xl bg-[#B3261E] p-3">
          <div className="mb-2 text-[14px] font-extrabold leading-tight">Em risco de vida, ligue agora</div>
          <EmergencyButtons />
        </div>

        {protocol ? (
          <div role="status" className="mt-5 flex flex-col items-center gap-2 pb-1 text-center">
            <CheckCircle2 className="h-11 w-11 text-white" />
            <p className="m-0 text-[17px] font-extrabold">Pedido enviado</p>
            <p className="m-0 rounded-md bg-black/25 px-3 py-1 text-[15px] font-bold tracking-[0.08em]">Protocolo {protocol}</p>
            <p className="m-0 text-[14px] leading-relaxed text-[#E3F0FA]">Nossa equipe vai chamar você pelo WhatsApp. O atendimento é feito por pessoas e pode demorar. Se for urgente, ligue 199 ou 193.</p>
            <button type="button" onClick={() => setOpen(false)} className="mt-2 w-full cursor-pointer rounded-lg bg-white px-4 py-3 text-sm font-extrabold text-[#163A5C]">Fechar</button>
          </div>
        ) : (
          <form onSubmit={submit} noValidate>
            <p className="m-0 mt-4 text-[13.5px] leading-relaxed text-[#E3F0FA]">
              Precisa de orientação ou apoio? Envie seus dados e a equipe do Nível Taquari chama você pelo WhatsApp ou repassa o pedido à Defesa Civil. Este botão <b>não substitui</b> os telefones acima.
            </p>

            <label className={labelCls} htmlFor="help-name">Seu nome</label>
            <input id="help-name" className={inputCls} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} placeholder="Maria da Silva" />

            <label className={labelCls} htmlFor="help-wa">Seu WhatsApp (com DDD)</label>
            <input id="help-wa" className={inputCls} value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} inputMode="tel" autoComplete="tel" maxLength={20} placeholder="(51) 99999-9999" />

            <label className={labelCls} htmlFor="help-msg">O que está acontecendo? (opcional)</label>
            <textarea id="help-msg" className={`${inputCls} min-h-[72px] resize-none`} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={500} placeholder="Ex.: a água entrou em casa e tem idosos aqui" />

            <div className={labelCls}>Onde você está</div>
            <button type="button" onClick={locate} disabled={locating} className="mt-1 flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-white/30 bg-white/10 px-3 py-2.5 text-[14px] font-bold text-white disabled:opacity-60">
              {locating ? <Loader2 className="h-4 w-4 animate-spin" /> : <LocateFixed className="h-4 w-4" />}
              {pos ? 'Atualizar minha localização' : 'Usar minha localização'}
            </button>
            {pos && <p className="m-0 mt-1.5 text-[12.5px] text-[#E3F0FA]">Localização anexada{pos.acc ? ` (precisão de cerca de ${Math.round(pos.acc)} m)` : ''}.</p>}
            {locError && <p role="alert" className="m-0 mt-1.5 text-[12.5px] text-[#FFE08A]">{locError}</p>}
            <input className={inputCls} value={address} onChange={(e) => setAddress(e.target.value)} maxLength={200} aria-label="Rua e bairro" placeholder={pos ? 'Rua e bairro (opcional)' : 'Rua e bairro'} />

            <div aria-hidden="true" style={{ position: 'absolute', left: '-9999px', height: 0, overflow: 'hidden' }}>
              <label>Não preencha este campo<input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} /></label>
            </div>

            <label className="mt-4 flex cursor-pointer items-start gap-2.5">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-1 h-4 w-4 shrink-0 cursor-pointer accent-white" />
              <span className="text-[12.5px] leading-snug text-[#E3F0FA]">
                Concordo em enviar meu nome, WhatsApp e localização à equipe do Nível Taquari para este atendimento, e que o pedido seja repassado à Defesa Civil se necessário. Os dados não são usados para outra finalidade e são apagados depois do atendimento.
              </span>
            </label>

            {error && <p role="alert" className="m-0 mt-3 text-[13px] font-semibold leading-snug text-[#FFE08A]">{error}</p>}

            <button type="submit" disabled={busy} className="mt-4 flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-white px-4 py-3 text-sm font-extrabold text-[#163A5C] disabled:opacity-60">
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              Enviar pedido de ajuda
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
