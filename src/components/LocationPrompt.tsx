import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, MapPin, X } from 'lucide-react';
import { City } from '../types';
import { findCityForPosition, getPosition, LocatedCity, MAX_DISTANCE_KM } from '../lib/geoCity';

interface LocationPromptProps {
  cities: City[];
  onLocated: (city: City) => void;
  // Só aparece depois que o aviso de site em desenvolvimento for fechado
  enabled: boolean;
}

type Phase = 'idle' | 'loading' | 'done' | 'outside' | 'denied' | 'error';

const PREF_KEY = 'nrt_geo_pref'; // 'dismissed' = tocou em "Agora não"; 'done' = já abriu na cidade dele
const SESSION_KEY = 'nrt_geo_auto'; // tentativa automática só uma vez por sessão

const readPref = (): string | null => {
  try {
    return localStorage.getItem(PREF_KEY);
  } catch {
    return null;
  }
};
const writePref = (v: string) => {
  try {
    localStorage.setItem(PREF_KEY, v);
  } catch {
    /* sem armazenamento: o aviso só volta na próxima visita */
  }
};

// Faixa discreta (só celular e tablet) que oferece abrir o site na cidade do usuário. A posição é usada só neste aparelho.
export const LocationPrompt: React.FC<LocationPromptProps> = ({ cities, onLocated, enabled }) => {
  const [phase, setPhase] = useState<Phase>('idle');
  const [visible, setVisible] = useState(false);
  const [result, setResult] = useState<LocatedCity | null>(null);
  const autoTried = useRef(false);

  const locate = useCallback(async () => {
    setVisible(true);
    setPhase('loading');
    try {
      const pos = await getPosition();
      const found = await findCityForPosition(pos.coords.latitude, pos.coords.longitude, cities);
      if (!found) {
        setPhase('outside');
        writePref('done');
        return;
      }
      setResult(found);
      onLocated(found.city);
      setPhase('done');
      writePref('done');
      window.setTimeout(() => setVisible(false), 3500); // "Abrimos na sua cidade": fecha sozinho
    } catch (e: any) {
      if (e && e.code === 1) {
        setPhase('denied'); // 1 = permissão negada
        writePref('dismissed');
      } else {
        setPhase('error');
      }
    }
  }, [cities, onLocated]);

  // Só celular e tablet, com as estações já carregadas
  useEffect(() => {
    if (!enabled || cities.length === 0 || autoTried.current) return;
    if (typeof window === 'undefined' || !window.matchMedia('(max-width: 1023px)').matches) return;
    autoTried.current = true;
    if (!('geolocation' in navigator)) return;
    const pref = readPref();
    if (pref === 'dismissed') return;
    // Se o usuário já liberou a localização antes, abre direto na cidade dele (uma vez por sessão); senão, mostra o convite
    const perms: any = (navigator as any).permissions;
    const askInvite = () => {
      if (pref !== 'done') {
        setVisible(true);
        setPhase('idle');
      }
    };
    if (perms?.query) {
      perms
        .query({ name: 'geolocation' })
        .then((st: { state: string }) => {
          if (st.state === 'granted') {
            let already = false;
            try {
              already = sessionStorage.getItem(SESSION_KEY) === '1';
              sessionStorage.setItem(SESSION_KEY, '1');
            } catch {
              /* ignora */
            }
            if (!already) locate();
          } else if (st.state === 'prompt') {
            askInvite();
          }
          // 'denied': não insiste
        })
        .catch(askInvite);
    } else {
      askInvite();
    }
  }, [cities, locate, enabled]);

  if (!visible) return null;

  const close = () => {
    setVisible(false);
    if (phase === 'idle') writePref('dismissed');
  };

  let text: React.ReactNode;
  if (phase === 'loading') text = 'Procurando sua cidade…';
  else if (phase === 'done' && result)
    text = result.sameMunicipality ? (
      <>Abrimos na sua cidade: <b className="notranslate" translate="no">{result.city.name}</b></>
    ) : (
      <>Estação mais próxima de você: <b className="notranslate" translate="no">{result.city.name}</b> ({Math.round(result.distanceKm)} km)</>
    );
  else if (phase === 'outside') text = `Não há estação a menos de ${MAX_DISTANCE_KM} km de você. Mostrando a cidade padrão.`;
  else if (phase === 'denied') text = 'Localização não liberada. Você pode permitir nas configurações do navegador.';
  else if (phase === 'error') text = 'Não foi possível obter sua localização agora.';
  else text = 'Abrir o site na sua cidade? Sua posição fica só neste aparelho.';

  const finished = phase !== 'idle' && phase !== 'loading';
  return (
    <div className="lg:hidden fixed inset-0 z-[80] flex items-center justify-center p-5 font-[family-name:Figtree,system-ui,sans-serif]" role="dialog" aria-modal="true" aria-label="Abrir na sua cidade">
      <div className="absolute inset-0 bg-black/70" onClick={phase === 'idle' || finished ? close : undefined} aria-hidden="true" />
      <div role="status" className="relative w-full max-w-[340px] rounded-2xl bg-[#2B333D] border border-[#3A434E] text-white shadow-2xl px-5 py-6 text-center">
        <span className="mx-auto mb-3 flex w-12 h-12 items-center justify-center rounded-full bg-[#343D48] text-[#7CC3E6]">
          {phase === 'loading' ? <Loader2 className="w-6 h-6 animate-spin" /> : <MapPin className="w-6 h-6" />}
        </span>
        {phase === 'idle' && <div className="text-[17px] font-extrabold mb-1">Abrir na sua cidade?</div>}
        <p className="m-0 text-[14px] leading-relaxed text-[#D5D9DD]">{text}</p>
        {phase === 'idle' && (
          <div className="mt-5 flex flex-col gap-2">
            <button type="button" onClick={locate} className="rounded-lg bg-white text-[#2B333D] px-4 py-3 text-sm font-extrabold cursor-pointer">
              Usar minha localização
            </button>
            <button type="button" onClick={close} className="rounded-lg px-4 py-2.5 text-sm font-semibold text-[#B4B9BF] cursor-pointer">
              Agora não
            </button>
          </div>
        )}
        {finished && phase !== 'done' && (
          <button type="button" onClick={close} className="mt-5 w-full rounded-lg bg-white text-[#2B333D] px-4 py-3 text-sm font-extrabold cursor-pointer">
            Ok
          </button>
        )}
      </div>
    </div>
  );
};
