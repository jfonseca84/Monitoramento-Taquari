/**
 * Comparação de e-mail em consultas do Supabase (PostgREST) sem que o texto vire padrão de busca.
 * No filtro `ilike`, `%` e `_` são curingas e `*` também (o PostgREST o converte em `%`). Um e-mail com esses caracteres poderia casar com o
 * e-mail de OUTRA pessoa (por exemplo, `adm_n@provedor.com` casaria com `admin@provedor.com`). Aqui:
 *  - `%`, `_` e `\` são escapados com barra invertida (comparação exata, sem diferenciar maiúsculas de minúsculas);
 *  - `*` não tem escape no PostgREST: nesse caso a comparação é exata com `eq` (diferencia maiúsculas, o que é o mais seguro).
 */
export const escaparLike = (valor: string): string => valor.replace(/[\\%_]/g, (c) => `\\${c}`);

// `consulta` é um construtor de consulta do supabase-js (com .ilike e .eq); tipado como any para não pesar o compilador.
export function casarEmail(consulta: any, email: string, coluna = 'email'): any {
  const e = email.trim();
  if (e.includes('*')) return consulta.eq(coluna, e);
  return consulta.ilike(coluna, escaparLike(e));
}
