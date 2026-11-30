import { supabase } from './supabase';

// Chamadas à API do SOS municipal (/api/sos/*). Sempre enviam o login (sessão do Supabase); o servidor decide o que a pessoa pode ver e fazer.

export interface SosResposta<T = any> { status: number; ok: boolean; body: T }

export const sosFetch = async <T = any>(caminho: string, corpo?: unknown): Promise<SosResposta<T>> => {
  if (import.meta.env.DEV && modoDemoSos()) {
    const { demoSos } = await import("./sosDemo");
    const demo = demoSos(caminho, corpo);
    if (demo) return demo as SosResposta<T>;
  }
  const { data } = (await supabase?.auth.getSession()) ?? { data: { session: null } };
  const token = data.session?.access_token ?? '';
  try {
    const res = await fetch(caminho, {
      method: corpo === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${token}`, ...(corpo === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
      cache: 'no-store'
    });
    let body: any = {};
    try { body = await res.json(); } catch { /* resposta sem corpo */ }
    return { status: res.status, ok: res.ok, body };
  } catch {
    return { status: 0, ok: false, body: { error: 'Sem conexão com o servidor.' } as any };
  }
};

export const PAPEL_ROTULO: Record<string, string> = {
  admin_municipal: 'Administrador municipal',
  coordenador: 'Coordenador',
  operador: 'Operador',
  integrante: 'Integrante de equipe'
};

// ---------- modo demonstração (SÓ no servidor de desenvolvimento, com ?demo na URL; nunca existe no site publicado) ----------
export const modoDemoSos = (): string | null => {
  if (!import.meta.env.DEV || typeof window === 'undefined') return null;
  const p = new URLSearchParams(window.location.search);
  return p.has('demo') ? p.get('demo') || 'painel' : null;
};
