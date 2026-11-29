import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Cloud, CloudRain, Sun } from 'lucide-react';

/**
 * Card da previsão por dia com troca animada (céu, ícone, número, condição e nome do dia).
 * Baseado no "Weather Day Switcher" da comunidade do transitions.dev (https://transitions.dev), adaptado ao site: fundo branco,
 * dados reais de chuva (mm) e tema escuro. Mantém as durações, as curvas e o fallback de "reduzir movimento" do original.
 */
/** clear = tempo bom (azul clarinho); cloudy/rain/storm = cinzas; heavy = chuva de atenção (amarelo suave); extreme = chuva de alerta (vermelho suave) */
export type WdSky = 'clear' | 'cloudy' | 'rain' | 'storm' | 'heavy' | 'extreme';
export type WdIcon = 'sun' | 'cloud' | 'rain';
export interface WdDay {
  key: string;
  /** nome curto na aba (Hoje, Amanhã, Terça) */
  tab: string;
  /** texto do dia no topo do card (Hoje · 29/11) */
  day: string;
  /** valor grande, sem a unidade (ex.: "<1", "2,1", "15") */
  value: string;
  cond: string;
  sky: WdSky;
  icon: WdIcon;
  /** linha de baixo (ex.: "Máx. 26° · Mín. 17°"); vazio se não houver */
  detail: string;
}

const CSS = `
.wd{--wd-fg:#1B222B;--wd-muted:rgba(27,34,43,.62);--wd-sun:#F2A200;--wd-cloud:#5E6B7A;--wd-rain:#4A5A6C;
--wd-bar:rgba(27,34,43,.06);--wd-pill:#FFFFFF;--wd-pill-shadow:0 1px 3px rgba(15,23,32,.18);--wd-drop:#4A5A6C;
--wd-line:rgba(27,34,43,.12);
--tabs-dur:250ms;--tabs-ease:cubic-bezier(.22,1,.36,1);
--icon-swap-dur:250ms;--icon-swap-blur:2px;--icon-swap-start-scale:.25;--icon-swap-ease:ease-in-out;
--digit-dur:500ms;--digit-distance:8px;--digit-stagger:70ms;--digit-blur:2px;--digit-ease:cubic-bezier(.34,1.45,.64,1);--digit-dir-x:0;--digit-dir-y:1;
--text-swap-dur:150ms;--text-swap-translate-y:4px;--text-swap-blur:2px;--text-swap-ease:ease-in-out;
--text-morph-dur:180ms;--text-morph-resize-dur:240ms;--text-morph-blur:2px;--text-morph-ease:cubic-bezier(.22,1,.36,1);
--wx-sky-fade:700ms;--wx-sky-ease:ease-in-out;--wx-drift-dur:16s;--wx-drift-distance:18px;--wx-rain-dur:800ms;
--wx-float-dur:4s;--wx-float-distance:3px;--wx-drop-dur:1100ms;--wx-spin-dur:30s;
--press-scale:.99;--press-dur:150ms;--ease-smooth-out:cubic-bezier(.22,1,.36,1);
position:relative;width:100%;border-radius:18px;overflow:hidden;isolation:isolate;color:var(--wd-fg);-webkit-font-smoothing:antialiased;
background:#fff;border:1px solid var(--wd-line);box-shadow:0 2px 10px rgba(15,23,32,.12)}
html.dark .wd{--wd-fg:#fff;--wd-muted:rgba(255,255,255,.7);--wd-sun:#FFD75E;--wd-cloud:#E6EDF5;--wd-rain:#E6EDF5;--wd-bar:rgba(255,255,255,.08);
--wd-pill:rgba(255,255,255,.16);--wd-pill-shadow:none;--wd-drop:#fff;--wd-line:rgba(255,255,255,.12);background:#222931}
:where(.wd) button{font:inherit;padding:0;border:0;background:none;color:inherit}
.wd-bg{position:absolute;inset:0;z-index:-1}
.wd-sky{position:absolute;inset:0;overflow:hidden;opacity:0;transition:opacity var(--wx-sky-fade) var(--wx-sky-ease)}
.wd-bg[data-wx="clear"] .wd-sky[data-key="clear"],.wd-bg[data-wx="cloudy"] .wd-sky[data-key="cloudy"],
.wd-bg[data-wx="rain"] .wd-sky[data-key="rain"],.wd-bg[data-wx="storm"] .wd-sky[data-key="storm"],.wd-bg[data-wx="heavy"] .wd-sky[data-key="heavy"],.wd-bg[data-wx="extreme"] .wd-sky[data-key="extreme"]{opacity:1}
.wd-sky[data-key="clear"]{background:linear-gradient(180deg,#f4faff 0%,#dcecfb 100%)}
.wd-sky[data-key="cloudy"]{background:linear-gradient(180deg,#f7f8fa 0%,#e9edf2 100%)}
.wd-sky[data-key="rain"]{background:linear-gradient(180deg,#f1f4f8 0%,#dfe6ee 100%)}
.wd-sky[data-key="storm"]{background:linear-gradient(180deg,#e7ebf0 0%,#d0d8e2 100%)}
.wd-sky[data-key="heavy"]{background:linear-gradient(180deg,#fff8de 0%,#fbe3a3 100%)}
.wd-sky[data-key="extreme"]{background:linear-gradient(180deg,#fdeceb 0%,#f5bdb7 100%)}
.wd[data-tone="heavy"]{border-color:#E9C145;box-shadow:0 2px 10px rgba(233,193,69,.35)}
.wd[data-tone="extreme"]{border-color:#D9483B;box-shadow:0 2px 10px rgba(217,72,59,.35)}
.wd[data-tone="clear"]{border-color:rgba(88,150,215,.35)}
.wd-sky{transition:opacity var(--wx-sky-fade) var(--wx-sky-ease)}
html.dark .wd-sky[data-key="clear"]{background:linear-gradient(180deg,#26384d 0%,#222931 100%)}
html.dark .wd-sky[data-key="heavy"]{background:linear-gradient(180deg,#4a4020 0%,#2f2a18 100%)}
html.dark .wd-sky[data-key="extreme"]{background:linear-gradient(180deg,#5a2623 0%,#331a19 100%)}
html.dark .wd-sky[data-key="cloudy"]{background:linear-gradient(180deg,#2c343e 0%,#39444f 100%)}
html.dark .wd-sky[data-key="rain"]{background:linear-gradient(180deg,#27323f 0%,#354558 100%)}
html.dark .wd-sky[data-key="storm"]{background:linear-gradient(180deg,#1f252d 0%,#303b47 100%)}
.wd-blob{position:absolute;border-radius:50%;animation:wd-drift var(--wx-drift-dur) ease-in-out infinite alternate}
.wd-blob--glow{width:200px;height:200px;right:-90px;bottom:-90px;background:radial-gradient(circle,rgba(255,196,110,.3),rgba(255,196,110,0) 65%)}
.wd-blob--cool{width:220px;height:220px;left:-100px;top:50px;background:radial-gradient(circle,rgba(120,170,225,.14),rgba(120,170,225,0) 68%);animation-duration:calc(var(--wx-drift-dur) * 1.3);animation-direction:alternate-reverse}
.wd-blob--cloud1{width:240px;height:140px;left:-70px;top:80px;background:radial-gradient(ellipse,rgba(110,125,145,.16),rgba(110,125,145,0) 68%)}
.wd-blob--cloud2{width:200px;height:120px;right:-70px;bottom:20px;background:radial-gradient(ellipse,rgba(110,125,145,.12),rgba(110,125,145,0) 68%);animation-duration:calc(var(--wx-drift-dur) * 1.25);animation-direction:alternate-reverse}
.wd-blob--mist{width:260px;height:160px;left:-50px;bottom:-30px;background:radial-gradient(ellipse,rgba(100,135,175,.2),rgba(100,135,175,0) 68%)}
.wd-blob--storm{width:240px;height:160px;right:-80px;top:30px;background:radial-gradient(ellipse,rgba(90,110,140,.22),rgba(90,110,140,0) 68%)}
html.dark .wd-blob--cloud1,html.dark .wd-blob--cloud2,html.dark .wd-blob--mist,html.dark .wd-blob--storm{filter:brightness(2.2)}
@keyframes wd-drift{from{transform:translate(0,0) scale(1)}to{transform:translate(var(--wx-drift-distance),calc(var(--wx-drift-distance) * -.6)) scale(1.08)}}
.wd-rain{position:absolute;inset:0}
.wd-rain>span{position:absolute;top:-24px;left:var(--x);width:1.5px;height:var(--len,16px);border-radius:1px;
background:linear-gradient(rgba(74,90,108,0),rgba(74,90,108,.4));animation:wd-fall var(--wx-rain-dur) linear infinite;animation-delay:calc(var(--wx-rain-dur) * var(--d) * -1)}
html.dark .wd-rain>span{background:linear-gradient(rgba(255,255,255,0),rgba(255,255,255,.42))}
@keyframes wd-fall{from{transform:translate(0,0) rotate(8deg)}to{transform:translate(-40px,300px) rotate(8deg)}}
.wd-body{padding:9px 16px 0}
.wd-place{font-size:13px;line-height:18px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wd-day{font-size:11px;line-height:14px;color:var(--wd-muted)}
.wd-hero{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:2px}
.wd-temp{flex:1;min-width:0;display:flex;align-items:baseline;font-size:34px;line-height:38px;font-weight:600;font-variant-numeric:tabular-nums}
.wd-unit{margin-left:4px;font-size:15px;font-weight:600;color:var(--wd-muted)}
.wd-cond{font-size:12px;line-height:16px;margin-top:1px}
.wd-hl{font-size:11px;line-height:14px;color:var(--wd-muted);font-variant-numeric:tabular-nums;white-space:nowrap;min-height:14px}
.wd-icon-swap{position:relative;display:inline-grid}
.wd-big{flex:none;width:42px;height:42px;display:grid;place-items:center;margin-top:8px}
.wd-icon-swap .wd-icon{grid-area:1/1;position:relative;display:grid;place-items:center;opacity:0;filter:blur(var(--icon-swap-blur));transform:scale(var(--icon-swap-start-scale));
transition:opacity var(--icon-swap-dur) var(--icon-swap-ease),filter var(--icon-swap-dur) var(--icon-swap-ease),transform var(--icon-swap-dur) var(--icon-swap-ease)}
.wd-icon-swap[data-state="sun"] .wd-icon[data-key="sun"],.wd-icon-swap[data-state="cloud"] .wd-icon[data-key="cloud"],.wd-icon-swap[data-state="rain"] .wd-icon[data-key="rain"]{opacity:1;filter:blur(0);transform:scale(1)}
.wd-big .wd-icon[data-key="sun"]{color:var(--wd-sun)}
.wd-big .wd-icon[data-key="cloud"]{color:var(--wd-cloud)}
.wd-big .wd-icon[data-key="rain"]{color:var(--wd-rain)}
.wd-idle{display:grid;place-items:center}
.wd-idle--spin{animation:wd-spin var(--wx-spin-dur) linear infinite}
.wd-idle--float{animation:wd-float var(--wx-float-dur) ease-in-out infinite alternate}
@keyframes wd-spin{to{transform:rotate(360deg)}}
@keyframes wd-float{from{transform:translateY(calc(var(--wx-float-distance) * -1))}to{transform:translateY(var(--wx-float-distance))}}
.wd-drops{position:absolute;left:50%;top:29px;width:18px;margin-left:-10px;display:flex;justify-content:space-between}
.wd-drops>span{width:2.5px;height:6px;border-radius:2px;background:var(--wd-drop);opacity:0;animation:wd-drop var(--wx-drop-dur) ease-in infinite}
.wd-drops>span:nth-child(2){animation-delay:calc(var(--wx-drop-dur) * .35)}
.wd-drops>span:nth-child(3){animation-delay:calc(var(--wx-drop-dur) * .7)}
@keyframes wd-drop{0%{transform:translateY(-2px);opacity:0}30%{opacity:1}100%{transform:translateY(9px);opacity:0}}
@keyframes wd-digit-pop-in{0%{transform:translate(calc(var(--digit-distance) * var(--digit-dir-x)),calc(var(--digit-distance) * var(--digit-dir-y)));opacity:0;filter:blur(var(--digit-blur))}100%{transform:translate(0,0);opacity:1;filter:blur(0)}}
.wd-digit-group{display:inline-flex;align-items:baseline}
.wd-digit{display:inline-block}
.wd-digit-group.is-animating .wd-digit{animation:wd-digit-pop-in var(--digit-dur) var(--digit-ease) both}
.wd-digit-group.is-animating .wd-digit[data-stagger="1"]{animation-delay:var(--digit-stagger)}
.wd-digit-group.is-animating .wd-digit[data-stagger="2"]{animation-delay:calc(var(--digit-stagger) * 2)}
.wd-digit-group.is-animating .wd-digit[data-same]{animation:none}
.wd-text-swap{display:inline-block;transform:translateY(0);filter:blur(0);opacity:1;transition:transform var(--text-swap-dur) var(--text-swap-ease),filter var(--text-swap-dur) var(--text-swap-ease),opacity var(--text-swap-dur) var(--text-swap-ease)}
.wd-text-swap.is-exit{transform:translateY(calc(var(--text-swap-translate-y) * -1));filter:blur(var(--text-swap-blur));opacity:0}
.wd-text-swap.is-enter-start{transform:translateY(var(--text-swap-translate-y));filter:blur(var(--text-swap-blur));opacity:0;transition:none}
.wd-morph{white-space:nowrap}
.wd-morph-swap{display:inline-grid;vertical-align:bottom;justify-items:start;transition:width var(--text-morph-resize-dur) var(--text-morph-ease)}
.wd-morph-swap>span{grid-area:1/1;white-space:pre;transition:opacity var(--text-morph-dur) var(--text-morph-ease),filter var(--text-morph-dur) var(--text-morph-ease)}
.wd-morph-new{opacity:0;filter:blur(var(--text-morph-blur))}
.wd-morph-swap.is-morphing .wd-morph-old{opacity:0;filter:blur(var(--text-morph-blur))}
.wd-morph-swap.is-morphing .wd-morph-new{opacity:1;filter:blur(0)}
.wd-tabs{position:relative;display:flex;align-items:center;gap:3px;padding:3px;margin:6px 8px 6px;border-radius:12px;background:var(--wd-bar)}
.wd-tab{position:relative;flex:1;min-width:0;height:31px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;font-size:10px;line-height:12px;font-weight:600;
color:var(--wd-muted);cursor:pointer;border-radius:9px;z-index:1;transition:color var(--tabs-dur) var(--tabs-ease),transform var(--press-dur) var(--ease-smooth-out);-webkit-tap-highlight-color:transparent;touch-action:manipulation;user-select:none}
.wd-tab:active{transform:scale(var(--press-scale));transition:color var(--tabs-dur) var(--tabs-ease),transform 0ms}
.wd-tab[aria-selected="true"]{color:var(--wd-fg)}
@media (hover:hover) and (pointer:fine){.wd-tab:not([aria-selected="true"]):hover{color:var(--wd-fg)}}
.wd-tab:focus-visible{outline:2px solid #1B222B;outline-offset:-2px}
html.dark .wd-tab:focus-visible{outline-color:#fff}
.wd-pill{position:absolute;top:3px;left:0;height:31px;width:0;background:var(--wd-pill);box-shadow:var(--wd-pill-shadow);border-radius:9px;transform:translateX(0);
transition:transform var(--tabs-dur) var(--tabs-ease),width var(--tabs-dur) var(--tabs-ease);will-change:transform,width;z-index:0;pointer-events:none}
.wd-box{border-radius:14px}
.wd-box-head{display:flex;align-items:center;justify-content:center;gap:6px;padding:7px 10px 4px;font-size:10px;line-height:13px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--wd-fg)}
.wd-box-head svg{flex:none;width:13px;height:13px;color:var(--wd-muted)}
.wd-box-head .wd-text-swap{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wd-box-cols{display:grid;grid-template-columns:repeat(3,1fr);gap:3px;padding:3px;margin:0 6px 6px;border-radius:10px;background:var(--wd-bar)}
.wd-box-cell{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;padding:4px 2px;border-radius:8px;text-align:center;background:transparent}
.wd-box-cell[data-level="1"]{background:rgba(217,119,10,.14)}.wd-box-cell[data-level="2"]{background:rgba(192,57,43,.16)}
.wd-box-lab{font-size:8.5px;line-height:10px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;color:var(--wd-muted)}
.wd-box-val{display:flex;align-items:baseline;justify-content:center;font-size:14px;line-height:17px;font-weight:700;font-variant-numeric:tabular-nums}
.wd-box-cell[data-level="1"] .wd-box-val{color:#D9770A}.wd-box-cell[data-level="2"] .wd-box-val{color:#C0392B}
html.dark .wd-box-cell[data-level="1"] .wd-box-val{color:#F2A65A}html.dark .wd-box-cell[data-level="2"] .wd-box-val{color:#F27A6B}
.wd-box-u{margin-left:2px;font-size:8.5px;font-weight:600;color:var(--wd-muted)}
.wd-st{width:100%}
.wd-st-head{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;padding:7px 6px 4px;text-align:center}
.wd-st-place{min-width:0;max-width:100%;font-size:10.5px;line-height:13px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wd-st-ic{flex:none;width:18px;height:18px}
.wd-st-ic.wd-icon-swap{display:inline-grid}
.wd-st-ic .wd-icon{width:18px;height:18px}
.wd-st-ic .wd-idle{width:18px!important;height:18px!important}
.wd-st-rows{position:relative;display:flex;flex-direction:column;gap:2px;padding:2px;margin:0 4px 4px;border-radius:9px;background:var(--wd-bar)}
.wd-st-row{position:relative;z-index:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:0;height:38px;border-radius:7px;color:var(--wd-muted);cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation;user-select:none;transition:color var(--tabs-dur) var(--tabs-ease),transform var(--press-dur) var(--ease-smooth-out)}
.wd-st-row:active{transform:scale(var(--press-scale))}
.wd-st-row[aria-selected="true"]{color:var(--wd-fg)}
.wd-st-day{font-size:9px;line-height:11px;font-weight:600;text-transform:uppercase;letter-spacing:.03em}
.wd-st-mm{font-size:14px;line-height:16px;font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap}
.wd-st-pill{position:absolute;left:2px;right:2px;top:0;height:38px;background:var(--wd-pill);box-shadow:var(--wd-pill-shadow);border-radius:7px;transform:translateY(0);transition:transform var(--tabs-dur) var(--tabs-ease),height var(--tabs-dur) var(--tabs-ease);will-change:transform;z-index:0;pointer-events:none}
@media (min-width:1700px){.wd-box{border-radius:16px}.wd-box-head{font-size:11px;padding:8px 12px 5px}.wd-box-lab{font-size:9.5px;line-height:11px}.wd-box-val{font-size:16px;line-height:19px}.wd-box-u{font-size:9.5px}.wd-box-cell{padding:5px 2px}}
@media (max-width:1499px){
.wd{border-radius:14px}.wd-body{padding:8px 12px 0}.wd-place{font-size:12px;line-height:15px}.wd-day{font-size:10px;line-height:13px}
.wd-hero{margin-top:0}.wd-temp{font-size:30px;line-height:34px}.wd-unit{font-size:12px;margin-left:3px}
.wd-big{width:36px;height:36px;margin-top:7px}.wd-big .wd-idle{width:32px!important;height:32px!important}.wd-drops{top:24px;width:16px;margin-left:-8px}
.wd-cond{font-size:11px;line-height:14px;margin-top:0}.wd-hl{font-size:10px;line-height:13px;min-height:13px}
.wd-tabs{margin:6px 6px 5px;padding:2px;border-radius:10px}.wd-tab{height:27px;font-size:9px;line-height:11px;border-radius:8px}.wd-pill{top:2px;height:27px;border-radius:8px}
.wd-tab>span:first-child,.wd-tab>span:first-child svg{width:13px!important;height:13px!important}}
@media (min-width:1700px){
.wd{border-radius:20px}.wd-body{padding:12px 20px 0}.wd-place{font-size:15px;line-height:20px}.wd-day{font-size:12px;line-height:16px}
.wd-temp{font-size:40px;line-height:44px}.wd-unit{font-size:17px}.wd-cond{font-size:13px;line-height:20px}.wd-hl{font-size:12px;line-height:16px}
.wd-big{width:46px;height:46px;margin-top:8px}.wd-drops{top:31px}.wd-tabs{margin:8px 10px 8px}.wd-tab{height:34px;font-size:10.5px;line-height:13px}.wd-pill{height:34px}}
@media (prefers-reduced-motion:reduce){
.wd-blob,.wd-rain>span,.wd-idle,.wd-drops>span{animation:none!important}.wd-rain{display:none}.wd-drops>span{opacity:1}
.wd-icon-swap .wd-icon{transition:opacity var(--icon-swap-dur) linear!important;filter:none!important;transform:none!important}
.wd-digit-group .wd-digit{animation:none!important}.wd-text-swap{transition:none!important}
.wd-morph-swap,.wd-morph-swap>span{transition:none!important}.wd-pill,.wd-tab,.wd-st-pill,.wd-st-row{transition:none!important}.wd-tab:active{transform:none}}
`;

let cssInjected = false;
function ensureCss() {
  if (cssInjected || typeof document === 'undefined') return;
  let el = document.getElementById('wd-switcher-css') as HTMLStyleElement | null;
  if (!el) { el = document.createElement('style'); el.id = 'wd-switcher-css'; document.head.appendChild(el); }
  if (el.textContent !== CSS) el.textContent = CSS;
  cssInjected = true;
}

type TimerEl = HTMLElement & { _swapTimer?: number; _morphTimer?: number };

// Número: só os dígitos que mudaram entram com o efeito (os iguais ficam parados)
function setDigits(group: HTMLElement, str: string) {
  const prev = (group.textContent || '').replace(/\s+/g, '');
  if (prev === str) return;
  let same = 0;
  while (same < prev.length && same < str.length && prev[same] === str[same]) same++;
  group.classList.remove('is-animating');
  group.replaceChildren();
  const chars = str.split('');
  chars.forEach((ch, i) => {
    const span = document.createElement('span');
    span.className = 'wd-digit';
    span.textContent = ch;
    if (i < same) span.dataset.same = '';
    if (i === chars.length - 2) span.dataset.stagger = '1';
    else if (i === chars.length - 1) span.dataset.stagger = '2';
    group.appendChild(span);
  });
  void group.offsetHeight;
  group.classList.add('is-animating');
}

// Condição do tempo: sai para cima e a nova entra de baixo
function swapText(el: TimerEl, next: string, durMs: number) {
  const target = el.dataset.next || el.textContent || '';
  if (target === next) return;
  el.dataset.next = next;
  clearTimeout(el._swapTimer);
  el.classList.remove('is-enter-start');
  el.classList.add('is-exit');
  el._swapTimer = window.setTimeout(() => {
    el.textContent = next;
    el.classList.remove('is-exit');
    el.classList.add('is-enter-start');
    void el.offsetHeight;
    el.classList.remove('is-enter-start');
  }, durMs);
}

// Nome do dia: só a parte que muda se dissolve e a largura acompanha
function morphText(el: TimerEl, next: string, waitMs: number) {
  const prev = el.dataset.text != null ? el.dataset.text : el.textContent || '';
  if (prev === next) return;
  el.dataset.text = next;
  clearTimeout(el._morphTimer);
  let a = 0;
  while (a < prev.length && a < next.length && prev[a] === next[a]) a++;
  let b = 0;
  while (b < prev.length - a && b < next.length - a && prev[prev.length - 1 - b] === next[next.length - 1 - b]) b++;
  const swap = document.createElement('span');
  swap.className = 'wd-morph-swap';
  const out = document.createElement('span');
  out.className = 'wd-morph-old';
  out.setAttribute('aria-hidden', 'true');
  out.textContent = prev.slice(a, prev.length - b);
  const inn = document.createElement('span');
  inn.className = 'wd-morph-new';
  inn.textContent = next.slice(a, next.length - b);
  swap.append(out, inn);
  el.textContent = '';
  el.append(next.slice(0, a), swap, next.slice(next.length - b));
  swap.style.width = out.getBoundingClientRect().width + 'px';
  void swap.offsetWidth;
  swap.classList.add('is-morphing');
  swap.style.width = inn.getBoundingClientRect().width + 'px';
  el._morphTimer = window.setTimeout(() => { el.textContent = next; }, waitMs + 40);
}

const IconOf: Record<WdIcon, React.ReactNode> = {
  sun: <Sun width="100%" height="100%" strokeWidth={1.6} />,
  cloud: <Cloud width="100%" height="100%" strokeWidth={1.6} />,
  rain: <CloudRain width="100%" height="100%" strokeWidth={1.6} />,
};

/** Fundo do céu (cores por situação, nuvens, gotas), usado pelo card dos dias e pelo formato estreito do celular */
const WdSky: React.FC<{ sky: WdSky }> = ({ sky }) => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelectorAll<HTMLElement>('.wd-rain').forEach((rain) => {
      if (rain.childElementCount) return;
      const n = parseInt(rain.getAttribute('data-count') || '12', 10);
      for (let i = 0; i < n; i++) {
        const sp = document.createElement('span');
        const x = ((i * 37) % 100) + (i % 3) * 2;
        sp.style.setProperty('--x', Math.min(x, 112) + '%');
        sp.style.setProperty('--d', ((i * 0.618) % 1).toFixed(3));
        sp.style.setProperty('--len', 12 + ((i * 7) % 10) + 'px');
        rain.appendChild(sp);
      }
    });
  }, []);
  return (
    <div ref={ref} className="wd-bg" data-wx={sky} aria-hidden="true">
      <div className="wd-sky" data-key="clear"><span className="wd-blob wd-blob--cool" /><span className="wd-blob wd-blob--glow" /></div>
      <div className="wd-sky" data-key="cloudy"><span className="wd-blob wd-blob--cloud1" /><span className="wd-blob wd-blob--cloud2" /></div>
      <div className="wd-sky" data-key="rain"><span className="wd-blob wd-blob--mist" /><span className="wd-rain" data-count="14" /></div>
      <div className="wd-sky" data-key="storm"><span className="wd-blob wd-blob--storm" /><span className="wd-rain" data-count="20" /></div>
      <div className="wd-sky" data-key="heavy"><span className="wd-blob wd-blob--storm" /><span className="wd-rain" data-count="20" /></div>
      <div className="wd-sky" data-key="extreme"><span className="wd-blob wd-blob--storm" /><span className="wd-rain" data-count="24" /></div>
    </div>
  );
};

export const WeatherDaySwitcher: React.FC<{ place: string; days: WdDay[]; ariaLabel?: string }> = ({ place, days, ariaLabel = 'Previsão dos próximos dias' }) => {
  const [sel, setSel] = useState(0);
  const idx = Math.min(sel, Math.max(0, days.length - 1));
  const d = days[idx];
  const rootRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const dayRef = useRef<HTMLSpanElement>(null);
  const condRef = useRef<HTMLSpanElement>(null);
  const valRef = useRef<HTMLSpanElement>(null);
  const detRef = useRef<HTMLSpanElement>(null);
  const started = useRef(false);

  useEffect(ensureCss, []);

  const ms = (name: string, fb: number) => {
    const v = parseFloat(getComputedStyle(rootRef.current as Element).getPropertyValue(name));
    return Number.isFinite(v) ? v : fb;
  };

  // Posição do indicador das abas: anima ao trocar de dia, encaixa sem animar na abertura e ao redimensionar
  useLayoutEffect(() => {
    const pill = pillRef.current, tab = tabRefs.current[idx];
    if (!pill || !tab) return;
    const move = (animate: boolean) => {
      const t = tabRefs.current[idx];
      if (!t) return;
      const prev = pill.style.transition;
      if (!animate) pill.style.transition = 'none';
      pill.style.transform = `translateX(${t.offsetLeft}px)`;
      pill.style.width = `${t.offsetWidth}px`;
      if (!animate) { void pill.offsetWidth; pill.style.transition = prev; }
    };
    move(started.current);
    const snap = () => move(false);
    window.addEventListener('resize', snap);
    const ro = typeof ResizeObserver !== 'undefined' && barRef.current ? new ResizeObserver(snap) : null;
    if (ro && barRef.current) ro.observe(barRef.current);
    return () => { window.removeEventListener('resize', snap); ro?.disconnect(); };
  }, [idx, days.length]);

  // Textos e número do dia escolhido: na abertura entram sem efeito; depois, com a troca animada
  useEffect(() => {
    if (!d) return;
    const dayEl = dayRef.current as TimerEl, condEl = condRef.current as TimerEl, valEl = valRef.current, detEl = detRef.current as TimerEl;
    if (!dayEl || !condEl || !valEl || !detEl) return;
    if (!started.current) {
      dayEl.textContent = d.day; dayEl.dataset.text = d.day;
      condEl.textContent = d.cond; condEl.dataset.next = d.cond;
      valEl.textContent = d.value;
      detEl.textContent = d.detail; detEl.dataset.next = d.detail;
      started.current = true;
      return;
    }
    morphText(dayEl, d.day, Math.max(ms('--text-morph-dur', 180), ms('--text-morph-resize-dur', 240)));
    swapText(condEl, d.cond, ms('--text-swap-dur', 150));
    setDigits(valEl, d.value);
    swapText(detEl, d.detail, ms('--text-swap-dur', 150));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d?.key, d?.day, d?.value, d?.cond, d?.detail]);

  if (!d) return null;
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const next = (idx + (e.key === 'ArrowRight' ? 1 : -1) + days.length) % days.length;
    setSel(next);
    tabRefs.current[next]?.focus();
  };

  return (
    <div ref={rootRef} className="wd" data-tone={d.sky} role="group" aria-label={ariaLabel}>
      <WdSky sky={d.sky} />

      <div className="wd-body" role="tabpanel" id="wd-panel" aria-live="polite">
        <div className="wd-place" title={place}>{place}</div>
        <div className="wd-day"><span className="wd-morph" ref={dayRef} /></div>
        <div className="wd-hero">
          <div className="wd-temp"><span className="wd-digit-group" ref={valRef} /><span className="wd-unit">mm</span></div>
          <div className="wd-big wd-icon-swap" data-state={d.icon} aria-hidden="true">
            <span className="wd-icon" data-key="sun"><span className="wd-idle wd-idle--spin" style={{ width: 40, height: 40 }}>{IconOf.sun}</span></span>
            <span className="wd-icon" data-key="cloud"><span className="wd-idle wd-idle--float" style={{ width: 40, height: 40 }}>{IconOf.cloud}</span></span>
            <span className="wd-icon" data-key="rain"><span className="wd-idle wd-idle--float" style={{ width: 40, height: 40 }}>{IconOf.rain}</span><span className="wd-drops"><span /><span /><span /></span></span>
          </div>
        </div>
        <div className="wd-cond"><span className="wd-text-swap" ref={condRef} /></div>
        <div className="wd-hl"><span className="wd-text-swap" ref={detRef} /></div>
      </div>

      <div ref={barRef} className="wd-tabs" role="tablist" aria-label="Dias da previsão" onKeyDown={onKey}>
        <span ref={pillRef} className="wd-pill" aria-hidden="true" />
        {days.map((x, i) => (
          <button
            key={x.key}
            ref={(el) => { tabRefs.current[i] = el; }}
            type="button"
            role="tab"
            aria-selected={i === idx}
            aria-controls="wd-panel"
            tabIndex={i === idx ? 0 : -1}
            className="wd-tab"
            onClick={() => setSel(i)}
          >
            <span aria-hidden className="flex h-4 w-4 items-center justify-center [&>svg]:h-4 [&>svg]:w-4">{({ sun: <Sun strokeWidth={2.2} />, cloud: <Cloud strokeWidth={2.2} />, rain: <CloudRain strokeWidth={2.2} /> } as Record<WdIcon, React.ReactNode>)[x.icon]}</span>
            <span>{x.tab}</span>
          </button>
        ))}
      </div>
    </div>
  );
};

/** Quadro de chuva das cabeceiras (agora, 24 h e 72 h), no mesmo estilo do card dos dias: nome com a troca animada e números que entram como no card de cima */
export interface WdBoxCol { label: string; value: string; level: 0 | 1 | 2 }
export const WdRainBox: React.FC<{ name: string; icon: React.ReactNode; cols: WdBoxCol[]; ariaLabel: string; onEnter?: () => void; onLeave?: () => void }> = ({ name, icon, cols, ariaLabel, onEnter, onLeave }) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLSpanElement>(null);
  const valRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const started = useRef(false);
  useEffect(ensureCss, []);
  const sig = cols.map((c) => c.value).join('|');
  useEffect(() => {
    const nameEl = nameRef.current as TimerEl | null;
    if (!nameEl) return;
    const swapMs = parseFloat(getComputedStyle(rootRef.current as Element).getPropertyValue('--text-swap-dur')) || 150;
    if (!started.current) {
      nameEl.textContent = name; nameEl.dataset.next = name;
      cols.forEach((c, i) => { const v = valRefs.current[i]; if (v) v.textContent = c.value; });
      started.current = true;
      return;
    }
    swapText(nameEl, name, swapMs);
    cols.forEach((c, i) => { const v = valRefs.current[i]; if (v) setDigits(v, c.value); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, sig]);
  return (
    <div ref={rootRef} className="wd wd-box" role="group" aria-label={ariaLabel} onMouseEnter={onEnter} onMouseLeave={onLeave}>
      <div className="wd-box-head" title={name}>{icon}<span className="wd-text-swap" ref={nameRef} /></div>
      <div className="wd-box-cols">
        {cols.map((c, i) => (
          <div key={c.label} className="wd-box-cell" data-level={c.level}>
            <span className="wd-box-lab">{c.label}</span>
            <b className="wd-box-val"><span className="wd-digit-group" ref={(el) => { valRefs.current[i] = el; }} />{c.value !== 'N/D' && <span className="wd-box-u">mm</span>}</b>
          </div>
        ))}
      </div>
    </div>
  );
};

/** Formato estreito para o celular: nome da cidade com o ícone pequeno da chuva ao lado e os dias empilhados (Hoje, Amanhã, Terça), um acima do outro */
export const WeatherDayStack: React.FC<{ place: string; days: WdDay[]; ariaLabel?: string }> = ({ place, days, ariaLabel = 'Previsão dos próximos dias' }) => {
  const [sel, setSel] = useState(0);
  const idx = Math.min(sel, Math.max(0, days.length - 1));
  const d = days[idx];
  const pillRef = useRef<HTMLSpanElement>(null);
  const rowRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const started = useRef(false);
  useEffect(ensureCss, []);
  useLayoutEffect(() => {
    const pill = pillRef.current;
    if (!pill) return;
    const move = (animate: boolean) => {
      const r = rowRefs.current[idx];
      if (!r) return;
      const prev = pill.style.transition;
      if (!animate) pill.style.transition = 'none';
      pill.style.transform = `translateY(${r.offsetTop}px)`;
      pill.style.height = `${r.offsetHeight}px`;
      if (!animate) { void pill.offsetWidth; pill.style.transition = prev; }
    };
    move(started.current);
    started.current = true;
    const snap = () => move(false);
    window.addEventListener('resize', snap);
    return () => window.removeEventListener('resize', snap);
  }, [idx, days.length]);
  if (!d) return null;
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const next = (idx + (e.key === 'ArrowDown' ? 1 : -1) + days.length) % days.length;
    setSel(next);
    rowRefs.current[next]?.focus();
  };
  return (
    <div className="wd wd-st" data-tone={d.sky} role="group" aria-label={ariaLabel}>
      <WdSky sky={d.sky} />
      <div className="wd-st-head">
        <span className="wd-st-ic wd-icon-swap" data-state={d.icon} aria-hidden="true">
          <span className="wd-icon" data-key="sun" style={{ color: 'var(--wd-sun)' }}><span className="wd-idle wd-idle--spin">{IconOf.sun}</span></span>
          <span className="wd-icon" data-key="cloud" style={{ color: 'var(--wd-cloud)' }}><span className="wd-idle wd-idle--float">{IconOf.cloud}</span></span>
          <span className="wd-icon" data-key="rain" style={{ color: 'var(--wd-rain)' }}><span className="wd-idle wd-idle--float">{IconOf.rain}</span></span>
        </span>
        <span className="wd-st-place" title={place}>{place}</span>
      </div>
      <div className="wd-st-rows" role="tablist" aria-orientation="vertical" aria-label="Dias da previsão" onKeyDown={onKey}>
        <span ref={pillRef} className="wd-st-pill" aria-hidden="true" />
        {days.map((x, i) => (
          <button
            key={x.key}
            ref={(el) => { rowRefs.current[i] = el; }}
            type="button"
            role="tab"
            aria-selected={i === idx}
            aria-label={`${x.tab}: ${x.cond}, ${x.value} mm`}
            tabIndex={i === idx ? 0 : -1}
            className="wd-st-row"
            onClick={() => setSel(i)}
          >
            <span className="wd-st-day">{x.tab}</span>
            <span className="wd-st-mm">{x.value}<span className="wd-box-u"> mm</span></span>
          </button>
        ))}
      </div>
    </div>
  );
};
