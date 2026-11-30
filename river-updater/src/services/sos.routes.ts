import http from 'http';
import { SosService, Resp } from './sos.service.js';
import { auditoriaSupabase, authSupabase, geoSupabase, repoSupabase } from './sos.supabase.js';
import { LoggerService } from '../logs/logger.service.js';

/**
 * Rotas /api/sos/* (SOS municipal, Fase 1). Todas exigem login (Authorization: Bearer <sessão do Supabase>).
 * O município e o papel NUNCA vêm do navegador: são lidos do cadastro a partir do login validado.
 * Estas rotas são separadas do SOS atual (/api/help/*, /api/admin/help*): uma falha aqui não afeta o recebimento de pedidos de ajuda.
 */
let servicoPadrao: SosService | null = null;
const servicoReal = (): SosService => (servicoPadrao ??= new SosService(repoSupabase, authSupabase, auditoriaSupabase, geoSupabase));
const CAB = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };

const lerCorpo = (req: http.IncomingMessage, max = 8192): Promise<any | null> => new Promise((resolve) => {
  let corpo = '';
  let grande = false;
  req.on('data', (c) => { if (grande) return; corpo += c; if (corpo.length > max) { grande = true; resolve(null); req.destroy(); } });
  req.on('end', () => { if (grande) return; try { resolve(corpo ? JSON.parse(corpo) : {}); } catch { resolve(null); } });
  req.on('error', () => resolve(null));
});

export function ehRotaSos(pathname: string): boolean { return pathname.startsWith('/api/sos/'); }

/** Trata a rota. Sempre responde. */
export async function tratarRotaSos(req: http.IncomingMessage, res: http.ServerResponse, pathname: string, params: URLSearchParams, servico: SosService = servicoReal()): Promise<void> {
  const enviar = (r: Resp) => { res.writeHead(r.status, CAB); res.end(JSON.stringify(r.body)); };
  try {
    const auth = String(req.headers['authorization'] || '');
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    const ator = await servico.resolverAtor(token);
    if (!ator) { enviar({ status: 401, body: { error: 'Acesso não autorizado.' } }); return; }

    const rota = pathname.replace(/\/+$/, '');
    const get = req.method === 'GET';
    const post = req.method === 'POST';
    if (!get && !post) { enviar({ status: 405, body: { error: 'Método não permitido' } }); return; }

    // Senha temporária: enquanto não for trocada, a pessoa só consegue ver quem ela é e trocar a senha
    const soTroca = ator.tipo === 'membro' && ator.membro.deve_trocar_senha;
    if (soTroca && rota !== '/api/sos/me' && rota !== '/api/sos/me/senha') { enviar({ status: 403, body: { error: 'Troque a senha temporária antes de continuar.', troca_senha: true } }); return; }

    if (get && rota === '/api/sos/me') { enviar(servico.me(ator)); return; }
    if (get && rota === '/api/sos/municipios') { enviar(await servico.listarMunicipios(ator)); return; }
    if (get && rota === '/api/sos/membros') { enviar(await servico.listarMembros(ator, params.get('municipio_id'))); return; }
    if (get && rota === '/api/sos/auditoria') { enviar(await servico.auditoria(ator, params.get('municipio_id'))); return; }

    if (post) {
      const corpo = await lerCorpo(req);
      if (corpo === null) { enviar({ status: 400, body: { error: 'Pedido inválido.' } }); return; }
      if (rota === '/api/sos/municipios') { enviar(await servico.criarMunicipio(ator, corpo)); return; }
      if (rota === '/api/sos/municipios/atualizar') { enviar(await servico.atualizarMunicipio(ator, corpo)); return; }
      if (rota === '/api/sos/membros') { enviar(await servico.criarMembro(ator, corpo)); return; }
      if (rota === '/api/sos/membros/atualizar') { enviar(await servico.atualizarMembro(ator, corpo)); return; }
      if (rota === '/api/sos/membros/redefinir-senha') { enviar(await servico.redefinirSenha(ator, corpo)); return; }
      if (rota === '/api/sos/me/senha') { enviar(await servico.trocarMinhaSenha(ator, corpo)); return; }
    }
    enviar({ status: 404, body: { error: 'Não encontrado.' } });
  } catch (e: any) {
    LoggerService.error('SOS', `Erro na rota ${pathname}: ${e?.message || e}`);
    if (!res.headersSent) { res.writeHead(500, CAB); res.end(JSON.stringify({ error: 'Erro ao processar.' })); }
  }
}
