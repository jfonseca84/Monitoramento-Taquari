// Avisos no celular (Web Push), sem cadastro. O que a pessoa escolheu fica só neste aparelho (cidade e tipos de aviso);
// o servidor guarda apenas o endereço técnico do aparelho, a cidade e os tipos.

export type PushTopic = 'rio' | 'chuva';
export interface PushPrefs { city: string; topics: PushTopic[] }
export type PushStatus = 'unsupported' | 'needs-install' | 'denied' | 'off' | 'on';

const PREFS_KEY = 'nrt_push_prefs';

const isIos = (): boolean => {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && (navigator as any).maxTouchPoints > 1);
};
export const isStandalone = (): boolean =>
  typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true);

/** O navegador sabe receber avisos? (No iPhone só funciona com o site instalado na Tela de Início.) */
export const pushCapable = (): boolean =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export const readPrefs = (): PushPrefs | null => {
  try {
    const v = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null');
    if (v && typeof v.city === 'string' && Array.isArray(v.topics)) return v as PushPrefs;
  } catch { /* ignora */ }
  return null;
};
const writePrefs = (p: PushPrefs | null) => {
  try {
    if (p) localStorage.setItem(PREFS_KEY, JSON.stringify(p));
    else localStorage.removeItem(PREFS_KEY);
  } catch { /* ignora */ }
};

export async function getPushStatus(): Promise<PushStatus> {
  if (isIos() && !isStandalone()) return 'needs-install';
  if (!pushCapable()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub && readPrefs()) return 'on';
  } catch { /* ignora */ }
  return 'off';
}

const urlBase64ToUint8Array = (b64: string): Uint8Array => {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

const post = async (url: string, body: unknown): Promise<Response> =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export type EnableResult = 'ok' | 'denied' | 'unsupported' | 'needs-install' | 'server-off' | 'error' | 'permission-timeout' | 'sw-timeout' | 'push-error';

// Cada etapa tem prazo: se o navegador não responde, a tela mostra o que fazer em vez de girar para sempre
const TIMEOUT = Symbol('timeout');
const within = <T,>(p: Promise<T>, ms: number): Promise<T | typeof TIMEOUT> =>
  Promise.race([p, new Promise<typeof TIMEOUT>((resolve) => setTimeout(() => resolve(TIMEOUT), ms))]);

/** Pede a permissão, inscreve o aparelho e manda cidade e tipos ao servidor. Também serve para trocar a cidade ou os tipos. */
export async function enablePush(prefs: PushPrefs): Promise<EnableResult> {
  if (isIos() && !isStandalone()) return 'needs-install';
  if (!pushCapable()) return 'unsupported';
  try {
    // 1) Permissão. No aplicativo instalado no computador o pedido pode demorar a aparecer ou ficar escondido: o prazo evita o giro infinito.
    let permission: NotificationPermission = Notification.permission;
    if (permission !== 'granted') {
      const answer = await within(Promise.resolve(Notification.requestPermission()), 45_000);
      if (answer === TIMEOUT) return 'permission-timeout';
      permission = answer as NotificationPermission;
    }
    if (permission !== 'granted') return 'denied';

    // 2) Chave pública do servidor
    const keyRes = await within(fetch('/api/push/key', { cache: 'no-store' }), 12_000);
    if (keyRes === TIMEOUT) return 'error';
    if (keyRes.status === 503) return 'server-off';
    if (!keyRes.ok) return 'error';
    const { publicKey } = await keyRes.json();

    // 3) Serviço do aplicativo: garante que está registrado e aguarda ficar ativo
    await navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    const reg = await within(navigator.serviceWorker.ready, 12_000);
    if (reg === TIMEOUT) return 'sw-timeout';

    // 4) Inscrição no serviço de notificações do navegador
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      try {
        const created = await within(reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) as unknown as BufferSource }), 25_000);
        if (created === TIMEOUT) return 'push-error';
        sub = created;
      } catch {
        return 'push-error'; // ex.: "push service error" (navegador sem acesso ao serviço de notificações do Google)
      }
    }

    // 5) Envia ao servidor
    const res = await within(post('/api/push/subscribe', { subscription: sub.toJSON(), city: prefs.city, topics: prefs.topics, userAgent: navigator.userAgent }), 12_000);
    if (res === TIMEOUT) return 'error';
    if (res.status === 503) return 'server-off';
    if (!res.ok) return 'error';
    writePrefs(prefs);
    return 'ok';
  } catch {
    return 'error';
  }
}

export async function disablePush(): Promise<boolean> {
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await post('/api/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => undefined);
      await sub.unsubscribe();
    }
    writePrefs(null);
    return true;
  } catch {
    return false;
  }
}

export const OPEN_PUSH_PANEL_EVENT = 'open-push-panel';

// Convite automático dentro do aplicativo instalado: se a pessoa disser "agora não", só voltamos a perguntar depois de 14 dias
const ASKED_KEY = 'nrt_push_asked';
const ASK_AGAIN_DAYS = 14;
export const pushAskedRecently = (): boolean => {
  try {
    const t = Number(localStorage.getItem(ASKED_KEY));
    return Number.isFinite(t) && t > 0 && Date.now() - t < ASK_AGAIN_DAYS * 24 * 3600 * 1000;
  } catch {
    return false;
  }
};
export const markPushAsked = () => {
  try { localStorage.setItem(ASKED_KEY, String(Date.now())); } catch { /* ignora */ }
};

// Versão do convite automático: ao subir este número, quem já tem o aplicativo instalado vê o painel de avisos mais uma vez
// (uma única vez), mesmo que tenha dispensado antes ou já esteja com os avisos ligados (para conferir as opções).
export const PUSH_PROMPT_VERSION = 2;
const VERSION_KEY = 'nrt_push_prompt_v';
export const pushPromptOutdated = (): boolean => {
  try { return Number(localStorage.getItem(VERSION_KEY) || 0) < PUSH_PROMPT_VERSION; } catch { return false; }
};
export const markPushPromptSeen = () => {
  try { localStorage.setItem(VERSION_KEY, String(PUSH_PROMPT_VERSION)); } catch { /* ignora */ }
};
