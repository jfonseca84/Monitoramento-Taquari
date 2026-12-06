import React, { useEffect, useRef, useState } from 'react';
import { REGUA, estadoRegua, geometriaRegua } from '../lib/regua';

// Régua do nível, à direita da foto, com as marcas viradas para a imagem de fundo (só no teste ?agua=1).
// A conta (13 m na linha, 19 m no barranco, a régua descendo acima disso) está em src/lib/regua.ts
// e é a mesma que o fundo usa para subir a água. Aqui só desenha.
const TOPO_PX = REGUA.TOPO_PX;

// Cores das faixas, de acordo com as cotas do rio da tela: até a atenção verde, atenção amarelo, alerta laranja, inundação vermelho
const VERDE = '#3DDC84';
const AMARELO = '#FFD84A';
const LARANJA = '#FF9A2E';
const VERMELHO = '#FF4D4D';
const SOMBRA = '0 0 3px rgb(4 36 82 / 0.75), 0 1px 2px rgb(4 36 82 / 0.6)';

interface Quadro { y13: number; pxPorMetro: number; y: (m: number) => number; fundo: number; nivelFundo: number }

export const RuaNivel: React.FC = () => {
  const boxRef = useRef<HTMLDivElement>(null);
  const contRef = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState<Quadro | null>(null);

  useEffect(() => {
    const scroller = boxRef.current?.closest('[data-main-scroll]') as HTMLElement | null;
    if (!scroller) return;
    const own = () => getComputedStyle(scroller).overflowY === 'auto';
    let frame = 0;
    let ultimo = '';
    const medir = () => {
      const h = own() ? scroller.clientHeight : window.innerHeight;
      const w = scroller.clientWidth;
      if (w && h) {
        // Mesma regra do fundo: no computador a linha fica logo abaixo do título "Cotas de referência"
        const rolled = own() ? scroller.scrollTop : Math.max(0, -scroller.getBoundingClientRect().top);
        let linha = 0.74;
        const titulo = own() && w >= 900 && window.innerWidth >= 1280
          ? scroller.querySelector('section[data-cotas]')?.firstElementChild : null;
        if (titulo) {
          const y = titulo.getBoundingClientRect().bottom - scroller.getBoundingClientRect().top + rolled + 8;
          linha = Math.min(0.76, Math.max(0.60, y / h));
        }
        // No celular o fundo não segue o nível, então a régua também fica na posição de repouso
        const nivel = own() ? estadoRegua.suave : NaN; // o fundo é quem faz o nível subir devagar
        const g = geometriaRegua(Number.isFinite(nivel) ? nivel : undefined, linha * h, h);
        const E = estadoRegua.escala;
        const chave = `${g.y(E ? E.normal : 13).toFixed(1)}|${g.y13.toFixed(1)}|${g.fundo.toFixed(1)}|${g.nivelFundo}|${E ? `${E.normal}-${E.flood}` : 'x'}`;
        if (chave !== ultimo) {
          ultimo = chave;
          setQ({ y13: g.y13, pxPorMetro: g.pxPorMetro, y: g.y, fundo: g.fundo, nivelFundo: g.nivelFundo });
        }
      }
      // A régua sobe junto com a água (a cena sobe com a rolagem), sempre grudada no nível
      if (contRef.current) contRef.current.style.transform = `translateY(${-(own() ? estadoRegua.desce : 0)}px)`;
      frame = requestAnimationFrame(medir);
    };
    frame = requestAnimationFrame(medir);
    return () => cancelAnimationFrame(frame);
  }, []);

  const E = estadoRegua.escala; // escala do rio que está na tela (as cotas dele)
  const yDe = (m: number) => (q ? q.y(m) : 0);
  const yBase = q ? q.fundo : 0; // limite de baixo: o nível normal com o rio em repouso; com o rio abaixo do normal, a régua desce até o metro inteiro do nível
  const corDoMetro = (m: number) => (!E ? VERDE : m >= E.flood ? VERMELHO : m >= E.alert ? LARANJA : m >= E.attention ? AMARELO : VERDE);
  // Passo dos números: de 2 em 2 m nos rios com intervalo grande (Lajeado), de 1 em 1 ou de 0,5 em 0,5 nos pequenos
  const passo = !E ? 2 : (E.flood - E.normal) >= 6 ? 2 : (E.flood - E.normal) >= 3 ? 1 : 0.5;
  const fmt = (m: number) => (Number.isInteger(m) ? String(m) : String(Math.round(m * 100) / 100).replace('.', ','));
  const marcas: { m: number; grande: boolean }[] = [];
  if (q && E) {
    // Da base (o metro inteiro do nível, quando o rio está abaixo do normal) até o topo: as marcas continuam de passo em passo a partir da cota normal
    const meio = passo / 2;
    const kMin = Math.ceil((q.nivelFundo - E.normal) / meio - 1e-9);
    for (let k = Math.min(0, kMin); ; k++) {
      const m = E.normal + k * meio;
      if (m > E.topo + 1e-9) break;
      if (m < q.nivelFundo - 1e-9) continue;
      const y = yDe(m);
      if (y < TOPO_PX - 1 || y > yBase + 1) continue;
      marcas.push({ m, grande: Math.abs(k) % 2 === 0 || Math.abs(m - E.topo) < 1e-9 || (q.nivelFundo < E.normal && Math.abs(m - q.nivelFundo) < 1e-9) }); // a marca da base (abaixo do normal) sempre com número
    }
  }

  return (
    <div ref={boxRef} className="agua-fundo sticky top-0 h-0 z-0 pointer-events-none hidden lg:block" aria-hidden data-regua-nivel>
      {q && E && (
        <div ref={contRef} className="absolute" style={{ right: 36, top: 0, width: 70, height: 0 }}>
          {/* haste da régua, por faixa de nível */}
          {[
            { de: Math.min(E.normal, q.nivelFundo), ate: E.attention, cor: VERDE },
            { de: E.attention, ate: E.alert, cor: AMARELO },
            { de: E.alert, ate: E.flood, cor: LARANJA },
            { de: E.flood, ate: E.topo, cor: VERMELHO },
          ].map(f => {
            const yIni = Math.min(yBase, yDe(f.de));
            const yFim = Math.max(TOPO_PX, yDe(f.ate));
            if (yFim >= yIni || f.ate <= f.de) return null;
            return (
              <div
                key={`${f.cor}${f.de}`}
                className="absolute rounded-full"
                style={{ left: 26, width: 4, top: yFim, height: yIni - yFim, background: f.cor, boxShadow: '0 0 4px rgb(4 36 82 / 0.6)' }}
              />
            );
          })}
          {estadoRegua.marcos.map((k) => {
            const y = yDe(k.m);
            if (y < TOPO_PX - 1 || y > yBase + 1) return null;
            return (
              <React.Fragment key={k.rotulo}>
                <div className="absolute rounded-full bg-white" style={{ left: 8, width: 38, height: 3, top: y - 1.5, boxShadow: '0 0 4px rgb(4 36 82 / 0.7)' }} />
                <div className="absolute text-right font-extrabold leading-tight" style={{ left: -134, top: y - 14, width: 130, fontSize: 11.5, color: '#fff', textShadow: SOMBRA }}>
                  {k.rotulo}<br /><span className="tabular-nums" style={{ fontSize: 11 }}>{fmt(k.m)} m</span>
                </div>
              </React.Fragment>
            );
          })}
          {marcas.map(({ m, grande }) => {
            const y = yDe(m);
            return (
              <React.Fragment key={m}>
                <div
                  className="absolute rounded-full"
                  style={{ left: 27, width: grande ? 19 : 11, height: grande ? 3 : 2, top: y - (grande ? 1.5 : 1), background: corDoMetro(m), boxShadow: '0 0 3px rgb(4 36 82 / 0.6)' }}
                />
                {grande && (
                  <div
                    className="absolute text-left font-bold tabular-nums leading-none"
                    style={{ left: 50, width: 42, top: y - 7, fontSize: 13, color: corDoMetro(m), textShadow: SOMBRA }}
                  >
                    {fmt(m)} m
                  </div>
                )}
              </React.Fragment>
            );
          })}
        </div>
      )}
    </div>
  );
};
