# Método da Consulta

O que falta pra Consulta ser excelente não é “mais API”. É **método**.

## Os 8 passos

1. **Entender** — tipar, corrigir typo, extrair assunto  
2. **Lembrar** — marcas (`consult_knowledge`) + aprendizados (`consult_learnings`) + CRM  
3. **Rotear** — CRM intel / orquestração / atalho duro (CNPJ/CEP/processo) / who_is/site  
4. **Buscar** — híbrido FTS (+ embeddings se BYOK) · APIs · grafo vivo  
5. **Montar** — board só com entidade; senão texto curto com fontes/confiança  
6. **Agir** — lead / esteira / copiar / abrir ficha  
7. **Falhar bem** — zero achado → frase zoada (“lá ele…”) + “formule melhor, chefe”  
8. **Aprender** — salvar marca **ou** `salvar aprendizado: …` (permanente, com confiança)

## Camada intel (`server/intel/`)

- Context · Memory · Hybrid Search · Knowledge Graph · Orchestrator (5 analistas)

## Regra de ouro

Se não achou, **não inventa** e **não despeja 116 APIs**. Devolve na lata e pede reformulação.

Se achou e a pessoa mandou salvar, na próxima pergunta sobre o mesmo nome a Consulta **já lembra**.
