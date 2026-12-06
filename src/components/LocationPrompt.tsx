import React, { useCallback, useEffect, useState } from 'react';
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
const HOME_KEY = 'nrt_home_city'; // cidade em que o site abre neste aparelho (slug); 'default' = usar a cidade padrão. Depois de gravada, a posição NUNCA é consultada de novo
let homeApplied = false; // a cidade guardada é aplicada uma vez por abertura do site (não volta a mudar a cidade quando a pessoa troca de aba)
let flowStarted = false; // o fluxo de localização roda uma vez por abertura do site

const readPref = (): string | null => {
  try {
    return localStorage.getItem(PREF_KEY);
  } catch {
    return null;
  }
};
const readHome = (): string | null => {
  try {
    return localStorage.getItem(HOME_KEY);
  } catch {
    return null;
  }
};
const writeHome = (v: string) => {
  try {
    localStorage.setItem(HOME_KEY, v);
  } catch {
    /* sem armazenamento: o aviso só volta na próxima visita */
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

  // silent: tentativa única sem aviso na tela, para quem já tinha liberado a localização antes de a cidade passar a ser guardada
  const locate = useCallback(async (silent = false) => {
    if (!silent) {
      setVisible(true);
      setPhase('loading');
    }
    try {
      const pos = await getPosition();
      const found = await findCityForPosition(pos.coords.latitude, pos.coords.longitude, cities);
      writePref('done');
      if (!found) {
        writeHome('default');
        if (!silent) setPhase('outside');
        return;
      }
      writeHome(found.city.slug); // a partir daqui o site sempre abre nesta cidade, sem checar onde a pessoa está
      onLocated(found.city);
      if (silent) return;
      setResult(found);
      setPhase('done');
      window.setTimeout(() => setVisible(false), 3500); // "Abrimos na sua cidade": fecha sozinho
    } catch (e: any) {
      if (e && e.code === 1) {
        writePref('dismissed'); // 1 = permissão negada
        if (!silent) setPhase('denied');
      } else {
        if (silent) writeHome('default'); // não insiste em toda abertura
        else setPhase('error');
      }
    }
  }, [cities, onLocated]);

  // Só celular e tablet, com as estações já carregadas
  useEffect(() => {
    if (!enabled || cities.length === 0 || typeof window === 'undefined') return;
    // Computador: o site abre sempre em Lajeado e só pede a permissão de localização ao navegador (a caixa do próprio navegador, sem aviso nosso).
    // Se a pessoa permitir, passa para a estação certa dela. Nada é guardado: na próxima abertura volta a abrir em Lajeado.
    if (!window.matchMedia('(max-width: 1023px)').matches) {
      if (flowStarted || window.location.pathname !== '/' || !('geolocation' in navigator)) return;
      flowStarted = true;
      getPosition()
        .then((pos) => findCityForPosition(pos.coords.latitude, pos.coords.longitude, cities))
        .then((found) => { if (found) onLocated(found.city); })
        .catch(() => { /* negou ou sem posição: fica em Lajeado */ });
      return;
    }
    // 1) Já existe uma cidade guardada neste aparelho: abre nela (só quando o endereço é o da página inicial) e não pergunta nem consulta a posição
    const home = readHome();
    if (home) {
      if (!homeApplied) {
        homeApplied = true;
        if (home !== 'default' && window.location.pathname === '/') {
          const c = cities.find((x) => x.slug === home);
          if (c) onLocated(c);
        }
      }
      return;
    }
    // 2) Ainda não há cidade guardada: o fluxo roda uma vez por abertura do site
    if (flowStarted) return;
    flowStarted = true;
    if (!('geolocation' in navigator)) return;
    const pref = readPref();
    if (pref === 'dismissed') return;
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
          if (st.state === 'granted') locate(pref === 'done'); // quem já tinha concluído antes: uma tentativa silenciosa para guardar a cidade
          else if (st.state === 'prompt') askInvite();
          // 'denied': não insiste
        })
        .catch(askInvite);
    } else {
      askInvite();
    }
  }, [cities, locate, enabled, onLocated]);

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
            <button type="button" onClick={() => locate()} className="rounded-lg bg-white text-[#2B333D] px-4 py-3 text-sm font-extrabold cursor-pointer">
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
