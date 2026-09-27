import React from 'react';
import { ShieldCheck, FlaskConical } from 'lucide-react';
import { City } from '../types';
import { FLOOD_MAPS, ManchaSource } from '../data/floodMaps';

interface ManchaPanelProps {
  city: City;
  source: ManchaSource;
  onChangeSource: (s: ManchaSource) => void;
  cota: number;
}

const OPTIONS: { key: ManchaSource; title: string; Icon: typeof ShieldCheck }[] = [
  { key: 'sgb', title: 'Mancha oficial do SGB', Icon: ShieldCheck },
  { key: 'proto', title: 'Nosso protótipo', Icon: FlaskConical }
];

// Painel da esquerda (no lugar do mapa das bacias) enquanto o menu de cotas está aberto: escolha da fonte da mancha
export const ManchaPanel: React.FC<ManchaPanelProps> = ({ city, source, onChangeSource, cota }) => {
  const cfg = FLOOD_MAPS[city.slug];
  if (!cfg) return null;
  const fmt = (list: number[]) => (list.length > 3 ? `${list[0]} a ${list[list.length - 1]} m` : list.map((c) => `${c} m`).join(', '));

  return (
    <aside aria-label="Fonte da mancha de inundação" className="w-full lg:h-full min-h-0 overflow-y-auto thin-y-scrollbar bg-[#EFF1F3] text-[#2B333D] px-5 py-6 flex flex-col gap-4">
      <div>
        <div className="text-sm font-light">Mancha de inundação</div>
        <div className="text-[24px] font-extrabold leading-tight notranslate" translate="no">{city.name}</div>
        <div className="text-xs text-[#58616B] mt-1">Cota {cota} m na régua do posto Estrela</div>
      </div>

      <fieldset className="flex flex-col gap-2.5 border-0 p-0 m-0">
        <legend className="text-[10px] font-extrabold uppercase tracking-wide text-[#58616B] mb-2">Fonte dos dados</legend>
        {OPTIONS.map(({ key, title, Icon }) => {
          const on = source === key;
          const has = cfg[key].cotas.includes(cota);
          return (
            <label
              key={key}
              className={`flex items-start gap-3 rounded-xl border px-3.5 py-3 cursor-pointer transition-colors ${
                on ? 'bg-[#2B333D] border-[#2B333D] text-white' : 'bg-white border-[#D5DAE0] text-[#2B333D] hover:border-[#9AA4AE]'
              }`}
            >
              <input type="radio" name="mancha-fonte" checked={on} onChange={() => onChangeSource(key)} className="mt-1 accent-[#7CC3E6]" />
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 text-sm font-extrabold">
                  <Icon className="w-4 h-4 shrink-0" strokeWidth={2} />
                  {title}
                </span>
                <span className={`block text-[11.5px] mt-0.5 leading-snug ${on ? 'text-[#C9CDD2]' : 'text-[#58616B]'}`}>
                  {key === 'sgb'
                    ? `Serviço Geológico do Brasil. Disponível: ${fmt(cfg.sgb.cotas)}.`
                    : `Parte da mancha oficial (19 m) e acrescenta o que o terreno de 30 m indica a mais. Cotas: ${fmt(cfg.proto.cotas)}.`}
                </span>
                {!has && <span className={`block text-[11px] mt-1 font-semibold ${on ? 'text-[#E9C145]' : 'text-[#9A6F00]'}`}>Sem dados para {cota} m</span>}
              </span>
            </label>
          );
        })}
      </fieldset>

      <div className="rounded-xl bg-white border border-[#D5DAE0] px-3.5 py-3 text-[11.5px] leading-relaxed text-[#3A434E]">
        <b>Como ler:</b> a área em azul é a que a água alcança quando a régua do posto Estrela marca a cota escolhida.
        {source === 'proto' && ' No protótipo, onde há mancha oficial do SGB ela prevalece e nunca é contrariada; o acréscimo vem do terreno e é aproximado. O recorte é limitado: em cotas altas a mancha pode parar na borda da área calculada.'}
      </div>

      <div className="text-[11px] leading-relaxed text-[#6B737C]">
        Indicativo. Não substitui os avisos da Defesa Civil.
      </div>
    </aside>
  );
};
