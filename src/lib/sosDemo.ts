import type { SosResposta } from './sosApi';
import { modoDemoSos } from './sosApi';

// Respostas de exemplo do SOS municipal para ver as telas no servidor de desenvolvimento (?demo). Só é carregado em desenvolvimento: não entra no site publicado.
const mk = (id: string, nome: string, email: string, papel: string, ativo = true, troca = false) => ({ id, municipio_id: 'm1', nome, email, telefone: null, papel, ativo, deve_trocar_senha: troca, criado_em: new Date().toISOString(), ultimo_acesso: new Date().toISOString(), desativado_em: null });
let demoTrocou = false;
let demoMembros = [mk('1', 'Maria Souza', 'maria@dc.exemplo', 'admin_municipal'), mk('2', 'João Operador', 'joao@dc.exemplo', 'operador'), mk('3', 'Ana Integrante', 'ana@dc.exemplo', 'integrante', false), mk('4', 'Pedro Coordenador', 'pedro@dc.exemplo', 'coordenador', true, true)];
export const demoSos = (caminho: string, corpo?: any): SosResposta | null => {
  const modo = modoDemoSos();
  if (!modo) return null;
  const r = (body: any, status = 200): SosResposta => ({ status, ok: status < 400, body });
  if (caminho.startsWith('/api/sos/me/senha')) { demoTrocou = true; return r({ ok: true }); }
  if (caminho === '/api/sos/me') return r({ tipo: 'membro', email: 'maria@dc.exemplo', membro: { id: '1', nome: 'Maria Souza', papel: 'admin_municipal', deve_trocar_senha: modo === 'troca' && !demoTrocou }, municipio: { id: 'm1', nome: 'Lajeado' }, pode_gerenciar_membros: true, papeis_criaveis: ['coordenador', 'operador', 'integrante'] });
  if (caminho.startsWith('/api/sos/membros/atualizar')) { demoMembros = demoMembros.map((m) => (m.id === corpo.id ? { ...m, ...corpo } : m)); return r({ ok: true }); }
  if (caminho.startsWith('/api/sos/membros/redefinir-senha')) return r({ senha_temporaria: 'K7M2-QX9P-A3BC' });
  if (caminho.startsWith('/api/sos/membros') && corpo === undefined) return r({ municipio: { id: 'm1', nome: 'Lajeado', ativo: true }, membros: demoMembros });
  if (caminho.startsWith('/api/sos/membros')) { const m = mk(String(Date.now()), corpo.nome, corpo.email, corpo.papel, true, true); demoMembros = [...demoMembros, m]; return r({ membro: m, senha_temporaria: 'K7M2-QX9P-A3BC' }); }
  if (caminho.startsWith('/api/sos/municipios') && corpo === undefined) return r({ municipios: [{ id: 'm1', nome: 'Lajeado', nome_geo: 'Lajeado', ativo: true, motivo_suspensao: null, criado_em: new Date().toISOString(), total_membros: 4, membros_ativos: 3 }, { id: 'm2', nome: 'Muçum', nome_geo: 'Muçum', ativo: false, motivo_suspensao: 'Teste', criado_em: new Date().toISOString(), total_membros: 1, membros_ativos: 1 }] });
  if (caminho.startsWith('/api/sos/auditoria')) return r({ eventos: [{ id: 'e1', user_email: 'global@exemplo', action: 'MUN_CRIAR', message: 'Município cadastrado: Lajeado', created_at: new Date().toISOString() }] });
  return r({ error: 'não simulado' }, 404);
};
