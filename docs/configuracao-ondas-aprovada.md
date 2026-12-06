# Configuração aprovada do fundo da Início: ondas e linha d'água

Aprovada pelo João em 06/12/2026.

## EXIGÊNCIA
**Sempre que a foto de fundo for trocada, estas configurações (ondas e transição na linha d'água) são aplicadas SEM NENHUMA ALTERAÇÃO.** Trocar a foto = mexer só na entrada da foto em `FOTOS` (arquivo, `topo`, `ancora`, `pe`, `linha`, `cobre` e as margens do `funil`). Nada do shader abaixo muda, a não ser que o João peça.

Arquivo: `src/components/WaterBackground.tsx` (shader `FRAG`).
Cópia completa deste estado: `.claude/config-ondas-aprovada-final/WaterBackground.tsx` (restaurar copiando de volta).
Cópia anterior (só ondas originais): `.claude/config-aprovada-2026-12-06/`.

## Como encaixar uma foto nova
- Colocar o arquivo em `public/images/` e criar a entrada em `FOTOS`.
- `funil: [margem esq., fundo do rio, margem dir., x do fundo]` fica na posição real do rio **na própria foto** (fração da foto). **Não somar o deslocamento de subida (`SOBE`/`SOBE_SOL`)** a esses valores: isso desloca a "água" e as ondas somem.
- Entradas atuais:

```ts
lajeadohd: { src: '/images/hero-lajeado-por-do-sol-hd.webp', chuva: '/images/hero-lajeado-chuva-hd.webp', topo: 0.0 + SOBE, ancora: 0.7387 + SOBE, pe: 0.4378 + SOBE, linha: 0.74, funil: [0.4359 + SOBE, 0.4311 + SOBE, 0.4525 + SOBE, 0.45] },
lajeadosol: { src: '/images/hero-lajeado-sol-ocaso.webp', topo: 0.0 + SOBE_SOL, ancora: 0.74 + SOBE_SOL, pe: 0.50 + SOBE_SOL, linha: 0.74, cobre: true, funil: [0.4981, 0.4933, 0.5147, 0.45] }, // funil na mesma relação com o pé do rio (pe) que o da lajeadohd
```

## Ondas junto à linha d'água
```glsl
  uv += onda * vec2(0.018, 0.012) * perto * perto;
```

## Funil de ondas rio adentro
```glsl
  // Funil de ondas rio adentro (só na foto de Lajeado): largo junto à linha, afinando no centro; as margens ficam paradas
  float funilLuz = 0.0;
  float longe = (funil.y - topo) * ph; // na tela, onde o rio some ao fundo
  if (funil.y > 0.0 && y > longe && y < line) {
    float cx = (aspect - pw) * 0.5 + (funil.w + 0.05 * chuva) * pw; // na chuva, o centro do funil vai um pouco mais para o meio da imagem
    float u = clamp((line - y) / (line - longe), 0.0, 1.0); // 0 na linha, 1 no fundo
    float meia = mix(aspect * (0.66 + 0.14 * chuva), 0.03, pow(u, 0.55 + 0.45 * chuva)); // na chuva: triângulo, pega as laterais perto da linha e vai afinando reto até o ponto no horizonte
    float cone = 1.0 - smoothstep(meia * (0.45 + 0.35 * chuva), meia, abs(p.x - cx));
    float beira = uv.x < funil.w ? mix(funil.x, funil.y, uv.x / funil.w) : mix(funil.y + 0.001, funil.z, clamp((uv.x - funil.w - 0.08) / (0.92 - funil.w), 0.0, 1.0));
    float lados = 0.40 * (1.0 - 0.45 * chuva) * (1.0 - smoothstep(0.45 - 0.20 * chuva, 0.95 - 0.30 * chuva, u)); // as laterais também se mexem, subindo até perto das margens
    float agem = smoothstep(beira + 0.001, beira + 0.013, uv.y); // só onde é água
    float agua = max(cone * (0.55 + 0.25 * chuva), lados) * agem; // centro mais suave: uma marolinha indo para o fundo
    float k = 1.0 / (y - longe + 0.085); // perspectiva: ondas menores quanto mais longe
    float o = noise(vec2((p.x - cx) * k * 3.2, k * 3.4 - t * 1.3)) - 0.5; // sobem em direção ao fundo
    uv += vec2(0.0045, 0.009) * (1.0 + 0.5 * chuva) * o * agua * (1.0 - (0.75 - 0.40 * chuva) * u); // ondas baixas, calmas e mais fracas ao longe
    // Lado esquerdo: mais água na foto, então mais ondas na frente (perto da linha); o lado direito fica como está
    float esq = 1.0 - smoothstep(cx - 0.05, cx + 0.12, p.x);
    float frente = 1.0 - smoothstep(0.0, 0.85, u);
    float oe = noise(vec2((p.x - cx) * k * 2.4 + 3.7, k * 3.0 - t * 1.1)) - 0.5;
    uv += vec2(0.006, 0.012) * (1.0 + 0.7 * chuva) * oe * esq * frente * agem;
    // Na chuva: o canto esquerdo da foto é mais alto (mais água ali); um pouco mais de onda para ficar parelho com o direito
    float canto = (1.0 - smoothstep(aspect * 0.10, aspect * 0.43, p.x)) * chuva; // vai até a frente dos silos
    float oc = noise(vec2(p.x * k * 2.0 + 9.1, k * 3.0 - t * 1.0)) - 0.5;
    uv += vec2(0.006, 0.012) * oc * canto * agem * (1.0 - 0.5 * u);
    funilLuz = (o * agua * (1.0 - 0.5 * u) * 0.55 + oe * esq * frente * agem * (0.35 + 0.25 * chuva) + oc * canto * agem * 0.4) * 0.8;
  }
```

## Brilho nas cristas
```glsl
col += mix(vec3(1.0, 0.86, 0.58), vec3(0.62, 0.74, 0.92), chuva) * funilLuz * (0.32 + 0.30 * chuva);
```

## Transição foto → água na linha d'água (sem faixa escura nem brilho)
Escurecimento do rio no tempo seco, que some perto da linha:
```glsl
col *= 1.0 - 0.22 * smoothstep(margem, margem + 0.07, y) * (1.0 - smoothstep(line - 0.07, line, y)) * (1.0 - chuva) * step(y, line); // o escurecimento some perto da linha, como na chuva: sem faixa escura
```
Degradê, reflexo e azul que desce sobre o rio:
```glsl
  // Degradê entre a foto e a água: o rio da foto vai ficando azul até mergulhar
  float inicio = clamp(margem, line - 0.055, line - 0.018);
  inicio = mix(inicio, line - 0.085, 1.0 - chuva); // tempo seco: o azul começa mais acima e o rio da foto desce suave até a água, como na chuva // o azul não sobe acima do pé da ponte
  float passa = smoothstep(inicio, line + 0.050, y);
  if (y > inicio && y < line + 0.050) {
    vec3 cima = col;
    vec2 reflexo = vec2(uv.x, ancora - (uv.y - ancora) * 0.6) + onda * 0.02; // foto espelhada logo abaixo da linha
    if (y > line) cima = temFoto > 0.5 ? mix(amostra(clamp(reflexo, 0.001, 0.999)) * 0.7, vec3(0.215, 0.545, 0.850), 0.65 * smoothstep(0.0, 0.03, y - line)) : col; // reflexo mais claro logo abaixo da linha: sem faixa escura
    vec3 baixo = mix(vec3(0.215, 0.545, 0.850), vec3(0.150, 0.440, 0.760), smoothstep(0.0, 0.09, y - line));
    baixo *= mix(1.0, 0.66, chuva);
    if (y <= line) baixo *= mix(1.0, 0.70, 1.0 - chuva); // tempo seco: o azul que desce sobre o rio da foto é mais fechado, sem formar brilho
    col = mix(cima, y > line ? col : baixo, passa);
  }
```
Fio do nível:
```glsl
  // Fio do nível (vai servir de régua), sem cor, efeito vidro: linha de luz com sombra fina logo abaixo
  float dpx = (y - line) * res.y; // distância em pixels (positiva abaixo da linha)
  col *= 1.0 - 0.07 * (1.0 - smoothstep(0.6, 3.2, abs(dpx - 2.8)));
  col = mix(col, vec3(1.0), (1.0 - smoothstep(0.3, 1.5, abs(dpx))) * 0.24);
```

## Sombra acima e abaixo da linha d'água (aprovada pelo João em 06/12/2026)
Ao simular nível alto, só a água sobe: não pode subir sombra junto sobre a cidade. Também aprovado: reflexo menos escuro logo abaixo da linha. NÃO alterar sem o João pedir.

```glsl
inicio = mix(inicio, max(line - 0.085, min(margem, line - 0.018)), 1.0 - chuva); // tempo seco: o azul não sobe acima do início do rio da foto
if (y <= line) baixo *= mix(1.0, 0.70, (1.0 - chuva) * smoothstep(margem - 0.03, margem + 0.02, y)); // o azul mais fechado só no rio da foto, nunca sobre a cidade
// reflexo logo abaixo da linha: mistura com o azul em 0.78 (antes 0.65)
cima = ... mix(amostra(...) * 0.7, vec3(0.215, 0.545, 0.850), 0.78 * smoothstep(0.0, 0.03, y - line)) ...
```

## Azul da água mais escuro (aprovado pelo João em 06/12/2026)
Para não ficar claro demais em alguns painéis, os azuis do corpo d'água foram escurecidos ~12% (os três juntos, para não haver emenda): `vec3(0.185, 0.470, 0.760)` (superfície e degradê), `vec3(0.130, 0.385, 0.680)` (degradê abaixo da linha) e `vec3(0.075, 0.300, 0.610)` (meio da água). Não alterar sem o João pedir.

## Botão de Simulação: bolinha da régua (aprovado em 06/12/2026)
Bolinha de 34 px (ícone de setas 19 px), cursor de mãozinha (`cursor-grab`, `active:cursor-grabbing`) em toda a régua. Arquivo: `src/components/RiverCardsCarousel.tsx` (`ControleNivel`).
