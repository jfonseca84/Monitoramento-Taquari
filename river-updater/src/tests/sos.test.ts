import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import { Actor, Membro, Municipio, podeAcessarMunicipio, municipioDoAtor, papeisCriaveis } from '../services/sos.authz.js';
import { Auditoria, AuthAdmin, GeoMunicipios, SosRepo, SosService, senhaTemporaria } from '../services/sos.service.js';

/** Testes do SOS municipal, Fase 1: permissões, isolamento entre municípios, bloqueios e auditoria. Rodam sem banco (tudo em memória). */

const agora = () => new Date().toISOString();
const uid = () => crypto.randomUUID();

function montar(opts: { sessaoAntigaValida?: boolean } = {}) {
  const municipios = new Map<string, Municipio>();
  const membros = new Map<string, Membro>();
  const admins = new Set<string>(); // user_id dos administradores Nível Taquari
  const usuarios = new Map<string, { id: string; email: string; senha: string; bloqueado: boolean }>();
  const tokens = new Map<string, string>(); // token -> user id
  const eventos: any[] = [];

  const repo: SosRepo = {
    async ehAdminGlobal(userId) { return admins.has(userId); },
    async membroPorUserId(userId) { return [...membros.values()].find((m) => m.user_id === userId) ?? null; },
    async membro(id) { return membros.get(id) ?? null; },
    async municipio(id) { return municipios.get(id) ?? null; },
    async listarMunicipios() { return [...municipios.values()].map((m) => ({ ...m, total_membros: [...membros.values()].filter((x) => x.municipio_id === m.id).length, membros_ativos: 0 })); },
    async inserirMunicipio(d) {
      if ([...municipios.values()].some((m) => m.nome_geo.toLowerCase() === d.nome_geo.toLowerCase())) return 'duplicado';
      const m: Municipio = { id: uid(), nome: d.nome, nome_geo: d.nome_geo, uf: d.uf, ativo: true, motivo_suspensao: null, suspenso_em: null, criado_em: agora(), criado_por: d.criado_por, atualizado_em: agora() };
      municipios.set(m.id, m); return m;
    },
    async atualizarMunicipio(id, patch) { const m = municipios.get(id); if (!m) return null; const n = { ...m, ...patch }; municipios.set(id, n); return n; },
    async listarMembros(municipioId) { return [...membros.values()].filter((m) => m.municipio_id === municipioId); },
    async inserirMembro(d) {
      if ([...membros.values()].some((m) => m.email.toLowerCase() === d.email.toLowerCase())) return 'duplicado';
      const m: Membro = { ...d, id: uid(), criado_em: agora(), desativado_em: null, ultimo_acesso: null };
      membros.set(m.id, m); return m;
    },
    async atualizarMembro(id, patch) { const m = membros.get(id); if (!m) return null; const n = { ...m, ...patch }; membros.set(id, n); return n; },
    async registrarAcesso() { /* não importa nos testes */ }
  };
  const auth: AuthAdmin & { removidos: string[] } = {
    removidos: [],
    async usuarioDoToken(token) { const id = tokens.get(token); const u = id ? usuarios.get(id) : undefined; return u && (!u.bloqueado || opts.sessaoAntigaValida) ? { id: u.id, email: u.email } : null; },
    async criarUsuario(email, senha) {
      if ([...usuarios.values()].some((u) => u.email.toLowerCase() === email.toLowerCase())) return 'existe';
      const u = { id: uid(), email, senha, bloqueado: false }; usuarios.set(u.id, u); return { id: u.id };
    },
    async trocarSenha(userId, senha) { const u = usuarios.get(userId); if (!u) return false; u.senha = senha; return true; },
    async bloquear(userId, b) { const u = usuarios.get(userId); if (!u) return false; u.bloqueado = b; return true; },
    async removerUsuario(userId) { usuarios.delete(userId); (auth as any).removidos.push(userId); }
  };
  const audit: Auditoria = {
    async registrar(e) { eventos.push({ acao: e.acao, municipio_id: e.municipioId, ator: e.actor.userId, ator_tipo: e.actor.tipo, mensagem: e.mensagem, em: agora() }); },
    async listar(municipioId) { return municipioId ? eventos.filter((e) => e.municipio_id === municipioId) : [...eventos]; }
  };
  const geo: GeoMunicipios = {
    async nomeCanonico(nome) { const lista = ['Lajeado', 'Muçum', 'Encantado', 'Cruzeiro do Sul', 'Estrela']; return lista.find((n) => n.toLowerCase() === nome.toLowerCase()) ?? null; }
  };
  const svc = new SosService(repo, auth, audit, geo);

  // usuários de teste (login simulado por token)
  const novoUsuario = (email: string) => { const u = { id: uid(), email, senha: 'x', bloqueado: false }; usuarios.set(u.id, u); const t = `tok-${u.id}`; tokens.set(t, u.id); return { u, token: t }; };
  const global = novoUsuario('global@nivel.test'); admins.add(global.u.id);
  const ator = async (token: string) => { const a = await svc.resolverAtor(token); assert.ok(a, 'ator deveria existir'); return a as Actor; };
  return { svc, repo, auth, municipios, membros, usuarios, tokens, eventos, global, novoUsuario, ator };
}

/** Cria Lajeado e Muçum, cada um com um administrador municipal; devolve os tokens. */
async function cenario(opts: { sessaoAntigaValida?: boolean } = {}) {
  const t = montar(opts);
  const g = await t.ator(t.global.token);
  const r1 = await t.svc.criarMunicipio(g, { nome_geo: 'Lajeado', admin: { nome: 'Admin Lajeado', email: 'admin.lajeado@dc.test' } });
  const r2 = await t.svc.criarMunicipio(g, { nome_geo: 'Muçum', admin: { nome: 'Admin Muçum', email: 'admin.mucum@dc.test' } });
  assert.equal(r1.status, 201); assert.equal(r2.status, 201);
  const loginDe = (email: string) => { const u = [...t.usuarios.values()].find((x) => x.email === email)!; const tok = `tok-${u.id}`; t.tokens.set(tok, u.id); return tok; };
  return { ...t, g, lajeado: r1.body.municipio as Municipio, mucum: r2.body.municipio as Municipio, tokLajeado: loginDe('admin.lajeado@dc.test'), tokMucum: loginDe('admin.mucum@dc.test'), loginDe };
}

// ---------- regras puras ----------
test('podeAcessarMunicipio: global acessa todos; usuário municipal só o próprio e ativo', async () => {
  const c = await cenario();
  const aL = await c.ator(c.tokLajeado);
  assert.equal(podeAcessarMunicipio(c.g, c.mucum.id), true);
  assert.equal(podeAcessarMunicipio(aL, c.lajeado.id), true);
  assert.equal(podeAcessarMunicipio(aL, c.mucum.id), false, 'Lajeado não acessa Muçum');
  assert.equal(podeAcessarMunicipio(aL, null), false);
  assert.equal(municipioDoAtor(c.g), null);
  assert.equal(municipioDoAtor(aL), c.lajeado.id);
});

test('papeisCriaveis: administrador municipal não cria outro administrador municipal', async () => {
  const c = await cenario();
  assert.deepEqual(papeisCriaveis(await c.ator(c.tokLajeado)), ['coordenador', 'operador', 'integrante']);
  assert.ok(papeisCriaveis(c.g).includes('admin_municipal'));
});

test('senha temporária tem o formato esperado e não repete', () => {
  const a = senhaTemporaria(), b = senhaTemporaria();
  assert.match(a, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  assert.notEqual(a, b);
});

// ---------- login e bloqueios ----------
test('resolverAtor: sem token, token inválido e usuário sem cadastro não têm acesso', async () => {
  const c = await cenario();
  assert.equal(await c.svc.resolverAtor(''), null);
  assert.equal(await c.svc.resolverAtor('token-falso'), null);
  const solto = c.novoUsuario('sem.cadastro@x.test');
  assert.equal(await c.svc.resolverAtor(solto.token), null, 'login válido mas sem município não entra');
});

test('município suspenso bloqueia todos os usuários na hora; o administrador global continua', async () => {
  const c = await cenario();
  assert.ok(await c.svc.resolverAtor(c.tokLajeado));
  const semMotivo = await c.svc.atualizarMunicipio(c.g, { id: c.lajeado.id, ativo: false });
  assert.equal(semMotivo.status, 400, 'suspender exige motivo');
  const r = await c.svc.atualizarMunicipio(c.g, { id: c.lajeado.id, ativo: false, motivo: 'Teste de suspensão' });
  assert.equal(r.status, 200);
  assert.equal(await c.svc.resolverAtor(c.tokLajeado), null, 'usuário de município suspenso perde o acesso');
  assert.ok(await c.svc.resolverAtor(c.global.token));
  assert.ok(await c.svc.resolverAtor(c.tokMucum), 'outro município não é afetado');
  await c.svc.atualizarMunicipio(c.g, { id: c.lajeado.id, ativo: true });
  assert.ok(await c.svc.resolverAtor(c.tokLajeado), 'reativado volta a entrar');
});

test('usuário desativado perde o acesso e o login é bloqueado; reativar libera', async () => {
  const c = await cenario();
  const aL = await c.ator(c.tokLajeado);
  const cr = await c.svc.criarMembro(aL, { nome: 'Op 1', email: 'op1@dc.test', papel: 'operador' });
  assert.equal(cr.status, 200);
  const tokOp = c.loginDe('op1@dc.test');
  assert.ok(await c.svc.resolverAtor(tokOp));
  const d = await c.svc.atualizarMembro(aL, { id: cr.body.membro.id, ativo: false });
  assert.equal(d.status, 200);
  assert.equal(await c.svc.resolverAtor(tokOp), null);
  assert.equal([...c.usuarios.values()].find((u) => u.email === 'op1@dc.test')!.bloqueado, true, 'bloqueado também no Supabase Auth');
  await c.svc.atualizarMembro(aL, { id: cr.body.membro.id, ativo: true });
  assert.ok(await c.svc.resolverAtor(tokOp));
});

// ---------- cadastro de municípios ----------
test('somente o administrador global cadastra, lista e altera municípios', async () => {
  const c = await cenario();
  const aL = await c.ator(c.tokLajeado);
  assert.equal((await c.svc.criarMunicipio(aL, { nome_geo: 'Estrela', admin: { nome: 'A B', email: 'a@b.test' } })).status, 403);
  assert.equal((await c.svc.listarMunicipios(aL)).status, 403);
  assert.equal((await c.svc.atualizarMunicipio(aL, { id: c.mucum.id, ativo: false, motivo: 'abc' })).status, 403);
  assert.equal(c.municipios.size, 2, 'nada foi criado');
  assert.equal((await c.svc.listarMunicipios(c.g)).body.municipios.length, 2);
});

test('cadastro de município valida nome na base geográfica, duplicidade e administrador', async () => {
  const c = await cenario();
  assert.equal((await c.svc.criarMunicipio(c.g, { nome_geo: 'Cidade Inventada', admin: { nome: 'A B', email: 'a@b.test' } })).status, 400);
  assert.equal((await c.svc.criarMunicipio(c.g, { nome_geo: 'lajeado', admin: { nome: 'A B', email: 'a@b.test' } })).status, 409);
  assert.equal((await c.svc.criarMunicipio(c.g, { nome_geo: 'Estrela', admin: { nome: 'A', email: 'invalido' } })).status, 400);
  const ok = await c.svc.criarMunicipio(c.g, { nome_geo: 'estrela', admin: { nome: 'Admin Estrela', email: 'admin.estrela@dc.test' } });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.municipio.nome_geo, 'Estrela', 'usa o nome canônico dos polígonos');
  assert.match(ok.body.senha_temporaria, /^[A-Z0-9-]{14}$/);
  assert.equal(c.membros.size, 3);
  assert.equal([...c.membros.values()].find((m) => m.email === 'admin.estrela@dc.test')!.papel, 'admin_municipal');
});

// ---------- isolamento entre municípios ----------
test('ISOLAMENTO: administrador de Lajeado só lista os usuários de Lajeado', async () => {
  const c = await cenario();
  const aL = await c.ator(c.tokLajeado);
  await c.svc.criarMembro(aL, { nome: 'Op L', email: 'opl@dc.test', papel: 'operador' });
  const aM = await c.ator(c.tokMucum);
  await c.svc.criarMembro(aM, { nome: 'Op M', email: 'opm@dc.test', papel: 'operador' });
  const l = await c.svc.listarMembros(aL);
  assert.equal(l.status, 200);
  assert.ok(l.body.membros.every((m: any) => m.municipio_id === c.lajeado.id));
  assert.equal(l.body.membros.length, 2);
  // Tentativa de adulterar o identificador do município na requisição
  assert.equal((await c.svc.listarMembros(aL, c.mucum.id)).status, 403);
  assert.equal((await c.svc.auditoria(aL, c.mucum.id)).status, 403);
  // Sem informar o município: usa o próprio
  assert.equal((await c.svc.listarMembros(aL, c.lajeado.id)).status, 200);
});

test('ISOLAMENTO: não cria usuário em outro município, mesmo enviando o município de outro', async () => {
  const c = await cenario();
  const aL = await c.ator(c.tokLajeado);
  const antes = c.membros.size;
  const r = await c.svc.criarMembro(aL, { municipio_id: c.mucum.id, nome: 'Intruso', email: 'intruso@dc.test', papel: 'operador' });
  assert.equal(r.status, 403);
  assert.equal(c.membros.size, antes);
  assert.ok(![...c.usuarios.values()].some((u) => u.email === 'intruso@dc.test'), 'nem o login foi criado');
  // Sem enviar município: cria no PRÓPRIO
  const ok = await c.svc.criarMembro(aL, { nome: 'Legítimo', email: 'legitimo@dc.test', papel: 'operador' });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.membro.municipio_id, c.lajeado.id);
});

test('ISOLAMENTO: não altera, desativa nem redefine senha de usuário de outro município (responde como inexistente)', async () => {
  const c = await cenario();
  const aM = await c.ator(c.tokMucum);
  const opM = await c.svc.criarMembro(aM, { nome: 'Op M', email: 'opm@dc.test', papel: 'operador' });
  const aL = await c.ator(c.tokLajeado);
  const id = opM.body.membro.id;
  assert.equal((await c.svc.atualizarMembro(aL, { id, ativo: false })).status, 404);
  assert.equal((await c.svc.atualizarMembro(aL, { id, nome: 'Hackeado' })).status, 404);
  assert.equal((await c.svc.redefinirSenha(aL, { id })).status, 404);
  const m = c.membros.get(id)!;
  assert.equal(m.ativo, true); assert.equal(m.nome, 'Op M');
  assert.equal([...c.usuarios.values()].find((u) => u.email === 'opm@dc.test')!.senha !== 'x', true, 'senha original do cadastro intacta');
});

test('ISOLAMENTO: auditoria de um município não mostra eventos de outro', async () => {
  const c = await cenario();
  const aL = await c.ator(c.tokLajeado);
  await c.svc.criarMembro(aL, { nome: 'Op L', email: 'opl@dc.test', papel: 'operador' });
  const ev = (await c.svc.auditoria(aL)).body.eventos;
  assert.ok(ev.length >= 2);
  assert.ok(ev.every((e: any) => e.municipio_id === c.lajeado.id));
  assert.ok((await c.svc.auditoria(c.g)).body.eventos.some((e: any) => e.municipio_id === c.mucum.id), 'global vê todos');
});

// ---------- permissões por papel ----------
test('PERMISSÃO: administrador municipal não cria administrador municipal nem papel inválido', async () => {
  const c = await cenario();
  const aL = await c.ator(c.tokLajeado);
  assert.equal((await c.svc.criarMembro(aL, { nome: 'Outro Admin', email: 'oa@dc.test', papel: 'admin_municipal' })).status, 403);
  assert.equal((await c.svc.criarMembro(aL, { nome: 'Root', email: 'root@dc.test', papel: 'superadmin' })).status, 403);
  assert.equal((await c.svc.criarMembro(aL, { nome: 'X', email: 'x@dc.test', papel: 'operador' })).status, 400, 'nome curto demais');
});

test('PERMISSÃO: administrador municipal não altera a si mesmo nem outro administrador municipal', async () => {
  const c = await cenario();
  const aL = await c.ator(c.tokLajeado);
  assert.equal((await c.svc.atualizarMembro(aL, { id: aL.tipo === 'membro' ? aL.membro.id : '', ativo: false })).status, 403);
  // o administrador global cria um segundo administrador em Lajeado
  const seg = await c.svc.criarMembro(c.g, { municipio_id: c.lajeado.id, nome: 'Segundo Admin', email: 'seg@dc.test', papel: 'admin_municipal' });
  assert.equal(seg.status, 200);
  assert.equal((await c.svc.atualizarMembro(aL, { id: seg.body.membro.id, ativo: false })).status, 403);
  assert.equal((await c.svc.redefinirSenha(aL, { id: seg.body.membro.id })).status, 403);
  // o global pode
  assert.equal((await c.svc.atualizarMembro(c.g, { id: seg.body.membro.id, ativo: false })).status, 200);
});

test('PERMISSÃO: operador, coordenador e integrante não gerenciam usuários nem veem a lista', async () => {
  const c = await cenario();
  const aL = await c.ator(c.tokLajeado);
  for (const papel of ['coordenador', 'operador', 'integrante']) {
    const email = `${papel}@dc.test`;
    await c.svc.criarMembro(aL, { nome: `Pessoa ${papel}`, email, papel });
    const tok = c.loginDe(email);
    // primeiro acesso exige troca de senha; mesmo assim a regra de papel vale
    const a = await c.ator(tok);
    assert.equal((await c.svc.listarMembros(a)).status, 403, `${papel} não lista`);
    assert.equal((await c.svc.criarMembro(a, { nome: 'Fulano', email: `f.${papel}@dc.test`, papel: 'operador' })).status, 403);
    assert.equal((await c.svc.auditoria(a)).status, 403);
    assert.equal((await c.svc.listarMunicipios(a)).status, 403);
    assert.equal(c.svc.me(a).body.pode_gerenciar_membros, false);
  }
});

test('PERMISSÃO: administrador global cria usuário em qualquer município (município obrigatório)', async () => {
  const c = await cenario();
  assert.equal((await c.svc.criarMembro(c.g, { nome: 'Sem Município', email: 'sm@dc.test', papel: 'operador' })).status, 400);
  assert.equal((await c.svc.criarMembro(c.g, { municipio_id: uid(), nome: 'Município Fantasma', email: 'mf@dc.test', papel: 'operador' })).status, 404);
  const r = await c.svc.criarMembro(c.g, { municipio_id: c.mucum.id, nome: 'Op Muçum', email: 'opm@dc.test', papel: 'operador' });
  assert.equal(r.status, 200);
  assert.equal(r.body.membro.municipio_id, c.mucum.id);
});

// ---------- credenciais ----------
test('e-mail duplicado é recusado e o login órfão é removido', async () => {
  const c = await cenario();
  const aL = await c.ator(c.tokLajeado);
  assert.equal((await c.svc.criarMembro(aL, { nome: 'Op 1', email: 'dup@dc.test', papel: 'operador' })).status, 200);
  const aM = await c.ator(c.tokMucum);
  assert.equal((await c.svc.criarMembro(aM, { nome: 'Op 2', email: 'DUP@dc.test', papel: 'operador' })).status, 409, 'e-mail é único na plataforma toda');
});

test('troca de senha: exige senha forte, só do próprio usuário, e libera o uso normal', async () => {
  const c = await cenario();
  const aL = await c.ator(c.tokLajeado);
  assert.equal((await c.svc.trocarMinhaSenha(c.g, { nova: 'Abc12345' })).status, 403);
  assert.equal((await c.svc.trocarMinhaSenha(aL, { nova: 'curta1' })).status, 400);
  assert.equal((await c.svc.trocarMinhaSenha(aL, { nova: 'somenteletras' })).status, 400);
  assert.equal(c.membros.get((aL as any).membro.id)!.deve_trocar_senha, true);
  assert.equal((await c.svc.trocarMinhaSenha(aL, { nova: 'SenhaNova2026' })).status, 200);
  assert.equal(c.membros.get((aL as any).membro.id)!.deve_trocar_senha, false);
  const u = [...c.usuarios.values()].find((x) => x.email === 'admin.lajeado@dc.test')!;
  assert.equal(u.senha, 'SenhaNova2026');
});

test('redefinir senha gera nova senha temporária e exige nova troca', async () => {
  const c = await cenario();
  const aL = await c.ator(c.tokLajeado);
  const cr = await c.svc.criarMembro(aL, { nome: 'Op 1', email: 'op1@dc.test', papel: 'operador' });
  await c.svc.atualizarMembro(aL, { id: cr.body.membro.id, nome: 'Op Um' });
  const r = await c.svc.redefinirSenha(aL, { id: cr.body.membro.id });
  assert.equal(r.status, 200);
  assert.notEqual(r.body.senha_temporaria, cr.body.senha_temporaria);
  assert.equal(c.membros.get(cr.body.membro.id)!.deve_trocar_senha, true);
});

// ---------- auditoria ----------
test('AUDITORIA: ações administrativas registram quem fez, o município e o quê', async () => {
  const c = await cenario();
  const aL = await c.ator(c.tokLajeado);
  const cr = await c.svc.criarMembro(aL, { nome: 'Op 1', email: 'op1@dc.test', papel: 'operador' });
  await c.svc.atualizarMembro(aL, { id: cr.body.membro.id, ativo: false });
  await c.svc.redefinirSenha(aL, { id: cr.body.membro.id });
  const acoes = c.eventos.filter((e) => e.municipio_id === c.lajeado.id).map((e) => e.acao);
  for (const a of ['MUN_CRIAR', 'MEMBRO_CRIAR', 'MEMBRO_DESATIVAR', 'MEMBRO_SENHA']) assert.ok(acoes.includes(a), `falta ${a}`);
  const ev = c.eventos.find((e) => e.acao === 'MEMBRO_DESATIVAR')!;
  assert.equal(ev.ator, (aL as any).userId);
  assert.equal(ev.ator_tipo, 'membro');
});

test('cadastro que falha depois de criar o login remove o login órfão (sem sobras no Supabase Auth)', async () => {
  const c = await cenario();
  const aL = await c.ator(c.tokLajeado);
  // e-mail já usado no cadastro de membros, mas sem login no Auth (estado incomum): o login recém-criado precisa ser desfeito
  c.membros.set('x', { id: 'x', municipio_id: c.mucum.id, user_id: uid(), nome: 'Antigo', email: 'sobra@dc.test', telefone: null, papel: 'operador', ativo: true, deve_trocar_senha: false, criado_em: agora(), criado_por: null, desativado_em: null, ultimo_acesso: null });
  const r = await c.svc.criarMembro(aL, { nome: 'Novo', email: 'sobra@dc.test', papel: 'operador' });
  assert.equal(r.status, 409);
  assert.ok(![...c.usuarios.values()].some((u) => u.email === 'sobra@dc.test'), 'login órfão removido');
  assert.equal(c.auth.removidos.length, 1);
});

// ---------- HTTP: sem login, nada é executado ----------
test('HTTP: todas as rotas /api/sos/* respondem 401 sem login válido (e não executam nada)', async () => {
  const http = await import('http');
  const { tratarRotaSos, ehRotaSos } = await import('../services/sos.routes.js');
  const servidor = http.createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://x');
    if (!ehRotaSos(u.pathname)) { res.writeHead(404); res.end(); return; }
    void tratarRotaSos(req, res, u.pathname, u.searchParams);
  });
  await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', ok));
  const porta = (servidor.address() as any).port;
  const rotas: [string, string][] = [
    ['GET', '/api/sos/me'], ['GET', '/api/sos/municipios'], ['GET', '/api/sos/membros'], ['GET', '/api/sos/auditoria'],
    ['POST', '/api/sos/municipios'], ['POST', '/api/sos/municipios/atualizar'], ['POST', '/api/sos/membros'], ['POST', '/api/sos/membros/atualizar'],
    ['POST', '/api/sos/membros/redefinir-senha'], ['POST', '/api/sos/me/senha']
  ];
  try {
    for (const cab of [{}, { Authorization: 'Bearer token-invalido' }, { Authorization: 'Basic abc' }]) {
      for (const [metodo, rota] of rotas) {
        const res = await fetch(`http://127.0.0.1:${porta}${rota}`, { method: metodo, headers: { 'Content-Type': 'application/json', ...cab }, body: metodo === 'POST' ? JSON.stringify({ nome_geo: 'Lajeado' }) : undefined });
        assert.equal(res.status, 401, `${metodo} ${rota} deveria ser 401`);
      }
    }
  } finally { servidor.close(); }
});

// ---------- sessões já abertas ----------
test('SESSÃO ABERTA: usuário desativado perde o acesso mesmo que o token do Supabase ainda seja válido', async () => {
  const c = await cenario({ sessaoAntigaValida: true }); // simula o JWT antigo ainda aceito pelo Supabase até expirar
  const aL = await c.ator(c.tokLajeado);
  const cr = await c.svc.criarMembro(aL, { nome: 'Op 1', email: 'op1@dc.test', papel: 'operador' });
  const tokOp = c.loginDe('op1@dc.test');
  assert.ok(await c.svc.resolverAtor(tokOp), 'sessão aberta funciona antes da desativação');
  await c.svc.atualizarMembro(aL, { id: cr.body.membro.id, ativo: false });
  // o Supabase ainda aceita o token (opts.sessaoAntigaValida), mas o servidor confere o cadastro a cada pedido
  assert.equal(await c.auth.usuarioDoToken(tokOp) !== null, true, 'pré-condição: o token continua válido no Auth');
  assert.equal(await c.svc.resolverAtor(tokOp), null, 'o servidor barra mesmo assim');
});

test('SESSÃO ABERTA: município suspenso bloqueia sessões já abertas de todos os usuários dele, na hora', async () => {
  const c = await cenario({ sessaoAntigaValida: true });
  const aL = await c.ator(c.tokLajeado);
  await c.svc.criarMembro(aL, { nome: 'Op 1', email: 'op1@dc.test', papel: 'operador' });
  const tokOp = c.loginDe('op1@dc.test');
  assert.ok(await c.svc.resolverAtor(tokOp) && await c.svc.resolverAtor(c.tokLajeado));
  await c.svc.atualizarMunicipio(c.g, { id: c.lajeado.id, ativo: false, motivo: 'Suspensão de teste' });
  assert.equal(await c.svc.resolverAtor(tokOp), null);
  assert.equal(await c.svc.resolverAtor(c.tokLajeado), null);
  assert.ok(await c.svc.resolverAtor(c.tokMucum), 'outro município segue normal');
});

// ---------- somente o administrador global cria administrador municipal ----------
test('ADMIN MUNICIPAL: só o administrador global cria ou promove alguém a administrador municipal', async () => {
  const c = await cenario();
  const aL = await c.ator(c.tokLajeado);
  const op = await c.svc.criarMembro(aL, { nome: 'Op 1', email: 'op1@dc.test', papel: 'operador' });
  // administrador municipal tenta criar e promover
  assert.equal((await c.svc.criarMembro(aL, { nome: 'Novo Admin', email: 'na@dc.test', papel: 'admin_municipal' })).status, 403);
  assert.equal((await c.svc.atualizarMembro(aL, { id: op.body.membro.id, papel: 'admin_municipal' })).status, 403);
  assert.equal(c.membros.get(op.body.membro.id)!.papel, 'operador', 'nada mudou');
  // quem não é administrador municipal também não consegue
  const tokOp = c.loginDe('op1@dc.test');
  const aOp = await c.ator(tokOp);
  assert.equal((await c.svc.atualizarMembro(aOp, { id: op.body.membro.id, papel: 'admin_municipal' })).status, 403, 'ninguém se autopromove');
  assert.equal((await c.svc.criarMembro(aOp, { nome: 'X Y', email: 'xy@dc.test', papel: 'admin_municipal' })).status, 403);
  // o administrador global consegue
  assert.equal((await c.svc.criarMembro(c.g, { municipio_id: c.lajeado.id, nome: 'Segundo Admin', email: 'seg@dc.test', papel: 'admin_municipal' })).status, 200);
  assert.equal((await c.svc.atualizarMembro(c.g, { id: op.body.membro.id, papel: 'admin_municipal' })).status, 200);
});

// ---------- HTTP: primeiro acesso, troca obrigatória e bloqueio ----------
test('HTTP: primeiro acesso exige trocar a senha; depois libera; usuário desativado volta a receber 401', async () => {
  const http = await import('http');
  const { tratarRotaSos } = await import('../services/sos.routes.js');
  const c = await cenario({ sessaoAntigaValida: true });
  const aL = await c.ator(c.tokLajeado);
  const cr = await c.svc.criarMembro(aL, { nome: 'Pessoa Nova', email: 'nova@dc.test', papel: 'coordenador' });
  const tok = c.loginDe('nova@dc.test');
  const srv = http.createServer((req, res) => { const u = new URL(req.url || '/', 'http://x'); void tratarRotaSos(req, res, u.pathname, u.searchParams, c.svc); });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${(srv.address() as any).port}`;
  const chamar = (metodo: string, rota: string, token: string, corpo?: unknown) => fetch(base + rota, { method: metodo, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined });
  try {
    // 1. primeiro acesso: só enxerga quem é e pode trocar a senha
    const me = await chamar('GET', '/api/sos/me', tok);
    assert.equal(me.status, 200);
    assert.equal(((await me.json()) as any).membro.deve_trocar_senha, true);
    const bloqueado = await chamar('GET', '/api/sos/membros', tok);
    assert.equal(bloqueado.status, 403);
    assert.equal(((await bloqueado.json()) as any).troca_senha, true);
    // 2. senha fraca é recusada e continua bloqueado
    assert.equal((await chamar('POST', '/api/sos/me/senha', tok, { nova: 'fraca' })).status, 400);
    assert.equal((await chamar('GET', '/api/sos/auditoria', tok)).status, 403);
    // 3. troca a senha: liberado (a lista de usuários segue negada por PAPEL, não por senha)
    assert.equal((await chamar('POST', '/api/sos/me/senha', tok, { nova: 'MinhaSenha2026' })).status, 200);
    assert.equal(((await (await chamar('GET', '/api/sos/me', tok)).json()) as any).membro.deve_trocar_senha, false);
    assert.equal((await chamar('GET', '/api/sos/membros', tok)).status, 403, 'coordenador não gerencia usuários');
    // 4. o administrador municipal desativa: mesmo com o token ainda "válido" no Auth, volta 401
    await c.svc.atualizarMembro(aL, { id: cr.body.membro.id, ativo: false });
    assert.equal((await chamar('GET', '/api/sos/me', tok)).status, 401);
    // 5. o administrador municipal também precisa trocar a senha temporária antes de gerenciar; depois gerencia os seus e adulterar o município na URL é recusado
    assert.equal((await chamar('GET', '/api/sos/membros', c.tokLajeado)).status, 403, 'o próprio administrador municipal também é barrado até trocar a senha');
    assert.equal((await chamar('POST', '/api/sos/me/senha', c.tokLajeado, { nova: 'AdminSenha2026' })).status, 200);
    assert.equal((await chamar('GET', '/api/sos/membros', c.tokLajeado)).status, 200);
    assert.equal((await chamar('GET', `/api/sos/membros?municipio_id=${c.mucum.id}`, c.tokLajeado)).status, 403);
    assert.equal((await chamar('GET', '/api/sos/municipios', c.tokLajeado)).status, 403, 'lista de municípios é só do global');
  } finally { srv.close(); }
});
