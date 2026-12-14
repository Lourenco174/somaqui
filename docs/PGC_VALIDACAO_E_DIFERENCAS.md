# Relatório de Extracção, Verificação e Excepções — PGC Angola

- **Versão do catálogo:** `PGC-AO-82-01-IVA-2019`
- **Designação:** PGC Angola — Decreto n.º 82/01 (actualizado com IVA — Dec. Pres. n.º 180/19)
- **Âmbito legal:** Sociedades Comerciais e Empresas Públicas (Artigo 2.º do Decreto n.º 82/01)
- **Exclusões expressas (Artigo 3.º):** Actividade bancária e instituições financeiras (plano próprio do BNA); Actividade seguradora e resseguradora (plano próprio da ARSEG); Órgãos da Administração do Estado (Sistema Contabilístico do Estado — Decreto Executivo n.º 179/23, de 23 de Agosto)
- **Diploma excluído explicitamente:** Decreto Executivo n.º 179/23, de 23 de Agosto (Plano de Contas do Estado — NÃO aplicável a sociedades comerciais)
- **Fonte primária utilizada:** https://angolex.com/paginas/decreto-presidencial/plano-geral-de-contabilidade-angolano-82a-01a.html
- **Checksum SHA-256 (HTML original):** `4559DAFF46A793CF2214482267CB8F6D28E6A6D3F6993A37A6364F6B3145B0CF`
- **Checksum SHA-256 (texto extraído):** `44894AA54B2F0646DEEAB0263CCDECFEDE5F51DE84D900F8B672E1DB75BDC8E7`
- **Fonte secundária consultada:** https://cooperativas.gov.ao/wp-content/uploads/2021/01/Plano-Geral-Contabilidade_IVA_actualizado-com-o-IVA.pdf — *Indisponível na data da consulta (2026-12-15: timeout TCP em cooperativas.gov.ao:443); recomenda-se conferência adicional com exemplar do Diário da República e contabilista inscrito na OCPCA.*
- **Data da consulta e geração:** 2026-12-15
- **Estado de validação:** `PENDING_PROFESSIONAL_REVIEW` (aguarda conferência final por contabilista inscrito na OCPCA frente ao Diário da República)
- **Classes incluídas:** Classes 1 a 8 (Contabilidade Geral obrigatória). Classe 0 (Ordem) e Classe 9 (Analítica) mantidas separadas/opcionais conforme pontos 2.1 e 2.3 das Disposições Gerais.

## Contagem verificada por Classe (Classes 1 a 8)

| Classe | Designação oficial | Total de contas extraídas |
| :--- | :--- | ---: |
| Classe 1 | Meios fixos e investimentos | 94 |
| Classe 2 | Existências | 35 |
| Classe 3 | Terceiros | 211 |
| Classe 4 | Meios monetários | 48 |
| Classe 5 | Capital e reservas | 18 |
| Classe 6 | Proveitos e ganhos por natureza | 154 |
| Classe 7 | Custos e perdas por natureza | 180 |
| Classe 8 | Resultados | 56 |
| **Total** | **Classes 1 a 8 (incl. contas IVA 34.5, 34.6, 63.5, 75.3.1.2)** | **796** |

## Distribuição por Nível Hierárquico

| Nível | Descrição | Quantidade |
| :---: | :--- | ---: |
| 1 | Classe (1 dígito) | 8 |
| 2 | Conta principal (2 dígitos) | 65 |
| 3 | Subconta nível 3 | 264 |
| 4 | Subconta nível 4 | 285 |
| 5 | Subconta nível 5 | 174 |

## Integridade Estrutural

- **Códigos únicos após normalização:** 796 (0 duplicados no catálogo final)
- **Contas sem pai na hierarquia:** 0
- **Contas IVA (Decreto Presidencial n.º 180/19) presentes na fonte:** 38
- **Excepções que exigem revisão de contabilista:** 11
- **Notas de normalização/lacunas informativas:** 18

## Excepções na Fonte que Exigem Revisão Profissional (OCPCA)

| Tipo | Linha | Código fonte | Código normalizado | Resolução aplicada / revisão necessária |
| :--- | ---: | :--- | :--- | :--- |
| `IDENTICAL_SIBLING_TITLE` | 2134 | `14.2` | `14.2` | Na fonte oficial, 14.1 e 14.2 aparecem ambos como "Obra em curso" (na prática contabilística: imobilizado corpóreo vs. incorpóreo em curso). Mantido texto literal da fonte com nota para revisão. |
| `SUMMARY_DETAIL_TITLE_DIFF` | 2221 | `22` | `22` | Título no quadro-resumo (L2196: "Matérias-primas, subsidiárias e de consumo") difere ligeiramente da lista detalhada (L2221: "Matérias-primas subsidiárias e de consumo"). Mantido o título do quadro-resumo oficial "Matérias-primas, subsidiárias e de consumo" com nota da variante. |
| `WRONG_PREFIX_TYPO` | 2363 | `31.8.1` | `32.8.1` | Linha em branco de desenvolvimento com gralha "31.8.1" sob "32.8 Fornecedores - facturas em recepção e conferência" ignorada como linha em branco reservada (não sobrescreve 31.8.1 Clientes - correntes). |
| `DUPLICATE_CODE_IN_SOURCE` | 2728 | `56.2.1` | `56.2.2` | Código "56.2.1" duplicado na fonte (L2727 "Avaliação" e L2728 "Realização"). Normalizado para "56.2.2 — Realização" com revisão contabilística obrigatória. |
| `SUMMARY_DETAIL_TITLE_DIFF` | 2771 | `62` | `62` | Título no quadro-resumo (L2739: "Prestações de serviços") difere ligeiramente da lista detalhada (L2771: "Prestações de serviço"). Mantido o título do quadro-resumo oficial "Prestações de serviços" com nota da variante. |
| `SUMMARY_DETAIL_TITLE_DIFF` | 2882 | `68` | `68` | Título no quadro-resumo (L2745: "Outros proveitos não operacionais") difere ligeiramente da lista detalhada (L2882: "Outros proveitos e ganhos não operacionais"). Mantido o título do quadro-resumo oficial "Outros proveitos não operacionais" com nota da variante. |
| `SUMMARY_DETAIL_TITLE_DIFF` | 2966 | `71` | `71` | Título no quadro-resumo (L2956: "Custo das mercadorias vendidas e das matérias consumidas") difere ligeiramente da lista detalhada (L2966: "Custo das existências vendidas"). Mantido o título do quadro-resumo oficial "Custo das mercadorias vendidas e das matérias consumidas" com nota da variante. |
| `DUPLICATE_CODE_IN_SOURCE` | 3128 | `76.6.1.2` | `76.6.1.4` | Código "76.6.1.2" duplicado na fonte (L3126 "Associadas" e L3128 "Fundos", cf. 76.5.1.4). Normalizado para "76.6.1.4 — Fundos" com revisão contabilística obrigatória. |
| `SUMMARY_DETAIL_TITLE_DIFF` | 3253 | `84` | `84` | Título no quadro-resumo (L3216: "Resultados em filiais e associadas") difere ligeiramente da lista detalhada (L3253: "Resultados financeiros em filiais e associadas"). Mantido o título do quadro-resumo oficial "Resultados em filiais e associadas" com nota da variante. |
| `SUMMARY_DETAIL_TITLE_DIFF` | 3268 | `87` | `87` | Título no quadro-resumo (L3219: "Imposto sobre os lucros") difere ligeiramente da lista detalhada (L3268: "Impostos sobre os lucros"). Mantido o título do quadro-resumo oficial "Imposto sobre os lucros" com nota da variante. |
| `SUMMARY_DETAIL_TITLE_DIFF` | 3273 | `88` | `88` | Título no quadro-resumo (L3220: "Resultado líquido do exercício") difere ligeiramente da lista detalhada (L3273: "Resultados líquidos do exercício"). Mantido o título do quadro-resumo oficial "Resultado líquido do exercício" com nota da variante. |

## Normalizações Automáticas e Lacunas Oficiais da Fonte

| Tipo | Linha | Código fonte | Código normalizado | Detalhe |
| :--- | ---: | :--- | :--- | :--- |
| `RESERVED_BLANK_CODE` | 2032 | `15` | `15` | Código principal 15 reservado/em branco na fonte oficial (disponível para futura regulamentação ou desenvolvimento conforme ponto 2.2). |
| `RESERVED_BLANK_CODE` | 2033 | `16` | `16` | Código principal 16 reservado/em branco na fonte oficial (disponível para futura regulamentação ou desenvolvimento conforme ponto 2.2). |
| `RESERVED_BLANK_CODE` | 2034 | `17` | `17` | Código principal 17 reservado/em branco na fonte oficial (disponível para futura regulamentação ou desenvolvimento conforme ponto 2.2). |
| `MALFORMED_CODE_SPACING` | 2424 | `34.5.4. 3` | `34.5.4.3` | Normalizado para "34.5.4.3" (filho de 34.5.4 IVA regularizações). |
| `RESERVED_BLANK_CODE` | 2613 | `46` | `46` | Código principal 46 reservado/em branco na fonte oficial (disponível para futura regulamentação ou desenvolvimento conforme ponto 2.2). |
| `RESERVED_BLANK_CODE` | 2614 | `47` | `47` | Código principal 47 reservado/em branco na fonte oficial (disponível para futura regulamentação ou desenvolvimento conforme ponto 2.2). |
| `MALFORMED_CODE_SPACING` | 2621 | `4 1.1.3` | `41.1.3` | Normalizado para "41.1.3" (filho de 41.1 Acções). |
| `RESERVED_BLANK_CODE` | 2672 | `46` | `46` | Código principal 46 reservado/em branco na fonte oficial (disponível para futura regulamentação ou desenvolvimento conforme ponto 2.2). |
| `RESERVED_BLANK_CODE` | 2675 | `47` | `47` | Código principal 47 reservado/em branco na fonte oficial (disponível para futura regulamentação ou desenvolvimento conforme ponto 2.2). |
| `RESERVED_BLANK_CODE` | 2701 | `59` | `59` | Código principal 59 reservado/em branco na fonte oficial (disponível para futura regulamentação ou desenvolvimento conforme ponto 2.2). |
| `RESERVED_BLANK_CODE` | 2735 | `59` | `59` | Código principal 59 reservado/em branco na fonte oficial (disponível para futura regulamentação ou desenvolvimento conforme ponto 2.2). |
| `RESERVED_BLANK_CODE` | 2960 | `74` | `74` | Código principal 74 reservado/em branco na fonte oficial (disponível para futura regulamentação ou desenvolvimento conforme ponto 2.2). |
| `OCR_OR_SPELLING_VARIANT` | 3037 | `75.2` | `75.2` | Variante OCR na fonte ("Fomecimentos e serviços de terceiros") corrigida para "Fornecimentos e serviços de terceiros". |
| `OCR_OR_SPELLING_VARIANT` | 3082 | `75.4` | `75.4` | Variante ortográfica na fonte ("Despesas confidênciais") mantida normalizada como "Despesas confidenciais". |
| `OUT_OF_ORDER_CODE` | 2835 | `66.1.4` | `66.1.4` | Ordenado numericamente (66.1.4 antes de 66.1.5) no catálogo normalizado. |
| `NUMBERING_GAP` | 2764 | `61.6` | `61.6` | Código 61.6 ausente na fonte oficial — não foi inventado. |
| `NUMBERING_GAP` | 2835 | `66.1.3` | `66.1.3` | Código 66.1.3 ausente na fonte oficial — não foi inventado. |
| `NUMBERING_GAP` | 2826 | `66.1.1.2` | `66.1.1.2` | Código 66.1.1.2 ausente na fonte oficial — não foi inventado. |

## Mapa de Migração do Plano Provisório Anterior (14 contas) → PGC Oficial

As 14 contas genéricas anteriores (incluindo o mapeamento incorrecto `4100 — Prestações de Serviços` na Classe 4 de Meios Monetários) são convertidas apenas mediante migração explícita, pré-visualização, confirmação e trilho de auditoria:

| Código antigo (MVP) | Designação antiga | Código PGC alvo | Designação oficial PGC | Observação |
| :--- | :--- | :--- | :--- | :--- |
| `1100` | Caixa (AOA) | `45.1` | Fundo fixo (Caixa) | Classe 4 — Meios monetários |
| `1200` | Depósitos à Ordem — Bancos (AOA) | `43.1` | Depósitos à ordem — Moeda nacional | Classe 4 — Meios monetários |
| `1300` | Clientes — Conta Corrente | `31.1.2.1` | Clientes correntes — Não grupo — Nacionais | Classe 3 — Terceiros |
| `1400` | Adiantamentos e Outros Devedores | `37.9` | Outros valores a receber e a pagar | Rever se 32.9.1 ou 36.3 |
| `2100` | Fornecedores — Conta Corrente | `32.1.2.1` | Fornecedores correntes — Não grupo — Nacionais | Classe 3 — Terceiros |
| `2200` | Obrigações e Retenções a Liquidar | `34.9` | Estado — Outros impostos | Rever subconta fiscal (34.1/34.3/34.5) |
| `2300` | Outras Contas a Pagar | `37.9` | Outros valores a receber e a pagar | Rever subconta de encargos a pagar (37.5) |
| `3100` | Capital Social | `51` | Capital | Classe 5 — Capital e reservas |
| `3200` | Resultados Transitados | `81` | Resultados transitados | Classe 8 — Resultados |
| `4100` | Prestações de Serviços *(INCORRECTO NA CLASSE 4)* | `62.1.1` | Prestações de serviço — Serviços principais — Mercado nacional | **Corrigido de Classe 4 para Classe 6** |
| `4200` | Vendas de Mercadorias *(INCORRECTO NA CLASSE 4)* | `61.3.1` | Vendas — Mercadorias — Mercado nacional | **Corrigido de Classe 4 para Classe 6** |
| `5100` | Fornecimentos e Serviços de Terceiros *(INCORRECTO NA CLASSE 5)* | `75.2` | Fornecimentos e serviços de terceiros | **Corrigido de Classe 5 para Classe 7** |
| `5200` | Despesas Administrativas e de Escritório *(INCORRECTO NA CLASSE 5)* | `75.2.17` | Material de escritório / FSE | Rever subconta FSE 75.2.x |
| `5300` | Encargos Bancários e Comissões *(INCORRECTO NA CLASSE 5)* | `76.7` | Serviços bancários | **Corrigido de Classe 5 para Classe 7** |
