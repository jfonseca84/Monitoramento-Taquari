# Auditoria de réguas — o que a ANA e a Defesa Civil RS têm e o site ainda não usa

Data: 07/11/2026. Fontes: lista de estações telemétricas da ANA (5.400, filtradas pela região do Guaíba), inventário da ANA e a rede hidrometeorológica da Defesa Civil RS (130 estações). Usinas hidrelétricas (CGH/PCH/UHE) foram excluídas.

## Cuidado com o que é "nível"

- Estações **operadas pela Defesa Civil (DCRS)** informam, em geral, a **altitude acima do mar** (ex.: Bom Jesus/Jaquirana 601 m; Travesseiro/Pouso Novo 71 m), não a altura da régua. Sem o zero de cada régua elas não mostram "quanto o rio está".
- Estações do **SGB** (Muçum 86510000: 3,77 m; Taquari 86950000: 3,81 m) informam altura de régua e batem com as que o site já mostra.
- A régua de Arroio do Meio/Forqueta (ANA 86878700, DCRS) informa altura de régua (15,24 m) — por isso foi cadastrada.

## Taquari-Antas: estações ativas que o site não usa (22)

| Código ANA | Estação | Rio | Defesa Civil | Situação da consulta à ANA |
|---|---|---|---|---|
| 86855000 | Teutônia | Arroio Boa Vista | DCRS-00010 | 750 leituras em 2 dias; última 15:10 |
| 86888400 | Santa Cruz Do Sul-Venâncio Aires | Arroio Castelhano | DCRS-00055 | 750 leituras em 2 dias; última 15:10 |
| 86739850 | Imigrante | Arroio Da Seca | DCRS-00009 | 750 leituras em 2 dias; última 15:10 |
| 86746680 | Canudos Do Vale | Arroio Forquetinha | DCRS-00068 | 747 leituras em 2 dias; última 15:10 |
| 86700005 | Encantado | Arroio Jacaré | DCRS-00082 | ANA respondeu erro (não verificada) |
| 86529500 | Marau | Arroio Marau | DCRS-00017 | 748 leituras em 2 dias; última 15:00 |
| 86640900 | Putinga | Arroio Putinga | DCRS-00007 | ANA respondeu erro (não verificada) |
| 86507220 | Cotiporão/Dois Lajeados | Rio Carreiro | DCRS-00057 | 746 leituras em 2 dias; última 15:00 |
| 86095100 | Bom Jesus/Jaquirana | Rio Das Antas | DCRS-00086 | 743 leituras em 2 dias; última 15:00 |
| 86297995 | Flores Da Cunha-Antônio Prado | Rio Das Antas | DCRS-00087 | 748 leituras em 2 dias; última 15:00 |
| 86329001 | Nova Roma/Farroupilha | Rio Das Antas | DCRS-00008 | 747 leituras em 2 dias; última 15:00 |
| 86744900 | Travesseiro/Pouso Novo | Rio Forqueta | DCRS-00011 | 750 leituras em 2 dias; última 15:10 |
| 86560020 | Guaporé - Anta Gorda | Rio Guaporé | DCRS-00121 | ANA respondeu erro (não verificada) |
| 86581000 | Muçum/Encantado | Rio Guaporé | DCRS-00091 | ANA respondeu erro (não verificada) |
| 86542000 | União Da Serra | Rio Guaporé | DCRS-00018 | 728 leituras em 2 dias; última 13:20 |
| 86342000 | Muitos Capões/Lagoa Vermelha | Rio Santa Rita | DCRS-00110 | 748 leituras em 2 dias; última 15:00 |
| 86120050 | São Francisco De Paula-Cambará Do Sul | Rio Tainhas | DCRS-00084 | 748 leituras em 2 dias; última 15:00 |
| 86733330 | Encantado/Roca Sales | Rio Taquari | DCRS-00092 | 749 leituras em 2 dias; última 15:10 |
| 86510000 | Muçum | Rio Taquari | — | 252 leituras em 2 dias; última 14:45 |
| 86950000 | Taquari | Rio Taquari | — | 252 leituras em 2 dias; última 14:45 |
| 86881001 | Venâncio Aires/Bom Retiro Do Sul | Rio Taquari | — | sem dados nos últimos 2 dias |
| 86410001 | Protásio Alves/Ipê | Rio Turvo | DCRS-00007 | 748 leituras em 2 dias; última 15:00 |

## Guaíba (fora do Taquari-Antas)

77 estações ativas fora do sistema (Caí, Sinos, Gravataí, Jacuí, Pardo, Vacacaí, Guaíba). Lista completa: gerar de novo com o mesmo cruzamento. Não foram checadas uma a uma.

## Pendências

- 4 consultas à ANA falharam com erro 500 (Anta Gorda, Muçum/Encantado, Putinga, Jacaré) e Venâncio Aires/Bom Retiro (86881001) não trouxe leituras: repetir.
- Decidir quais cadastrar e descobrir, para as da Defesa Civil, o zero da régua e as cotas.
- Coordenada da Barra do Fão no catálogo (−29,2783/−52,0514) difere da ANA (−29,2239/−52,1622).
