// Contagem do aplicativo instalado. Só conta quem ABRE O SITE PELO ÍCONE DO APLICATIVO (ou o navegador avisa que instalou):
// manda um código aleatório guardado neste aparelho, sem nome, telefone, localização ou IP. Visitantes comuns do site não são contados.
import { isStandalone } from './pushAlerts';

const ID_KEY = 'nrt_device_id';
const SESSION_KEY = 'nrt_app_pinged';

const deviceId = (): string | null => {
  try {
    let id = localStorage.getItem(ID_KEY);
    if (!id) {
      id = typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/[x]/g, () => ((Math.random() * 16) | 0).toString(16));
      localStorage.setItem(ID_KEY, id);
    }
    return id;
  } catch {
    return null;
  }
};

export const pingApp = (event: 'open' | 'installed'): void => {
  const id = deviceId();
  if (!id) return;
  try {
    fetch('/api/app/ping', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceId: id, event }), keepalive: true }).catch(() => undefined);
  } catch { /* ignora */ }
};

/** Chamado ao abrir o site: se foi pelo ícone do aplicativo, registra uma abertura por sessão. */
export const initAppPing = (): void => {
  if (typeof window === 'undefined' || !isStandalone()) return;
  try {
    if (sessionStorage.getItem(SESSION_KEY) === '1') return;
    sessionStorage.setItem(SESSION_KEY, '1');
  } catch { /* ignora */ }
  pingApp('open');
};
