# Lastro: plataforma pessoal de consolidação de investimentos

> **⚠️ Todos os dados deste repositório (imagens, demonstração, script de carga) são
> fictícios e gerados por script.** Nenhuma transação, posição ou valor corresponde a
> uma carteira real. Este é o repositório-vitrine; o desenvolvimento acontece em um
> repositório privado.

> **[Ver a demonstração ao vivo →](https://felipe-parente-costa.github.io/investimentos-showcase/)**
> Uma cópia congelada da plataforma, publicada como página estática: sem backend, sem
> banco e sem nenhuma rota de escrita. Os ativos e os preços são públicos e reais, para
> que os retornos sejam os que o mercado de fato deu; a composição da carteira, as
> quantidades, as datas e os proventos são sorteados por um script de semente fixa.

O Lastro é uma aplicação web **pessoal, de um usuário só**, que junta em um lugar os
investimentos de três fontes: B3 (extrato de Movimentação), Avenue (extrato CSV) e
Binance (exports ou API somente leitura). O extrato entra como saiu da corretora e o
sistema calcula o resto: posições, preço médio nas convenções brasileiras (incluindo
eventos corporativos e empréstimo de ações), proventos, evolução do patrimônio,
rentabilidade e risco. Reimportar o mesmo arquivo não duplica nada, e as cotações, o
relatório mensal e o backup rodam sozinhos.

Ele responde, nesta ordem, às perguntas que um investidor faz:

- **Quanto tenho, e quanto rendeu?** Patrimônio em reais, com o caixa parado nas
  corretoras somado e fora de toda conta de rentabilidade, retorno pela TIR ao lado do
  que os mesmos aportes teriam dado no CDI, e retorno real, descontado o IPCA.
- **De onde veio o resultado?** O ganho separado em preço, vendas, proventos, dólar e
  custos, com as partes somando exatamente o total.
- **O que pode dar errado?** Queda máxima, perda de um dia ruim, cenários de estresse,
  concentração e correlação.
- **Para onde vai o próximo aporte?** Metas por segmento, sugestão que nunca manda
  vender, projeção de longo prazo e fronteira eficiente.

| | |
|---|---|
| **Backend** | Python 3.12 · FastAPI · SQLAlchemy 2 · Pydantic v2 · Alembic · APScheduler |
| **Frontend** | React · TypeScript · Vite · Tailwind · Recharts |
| **Banco** | SQLite (schema compatível com PostgreSQL) |
| **Cotações** | COTAHIST/B3 (fechamento oficial) · yfinance · Binance REST · PTAX/Bacen · Tesouro Transparente |
| **Proventos** | Suplemento público de proventos da B3 (anunciados) · razão próprio (projeção) |

## Telas

| Visão geral | Desempenho |
|---|---|
| ![Visão geral](docs/screenshots/dashboard.png) | ![Desempenho](docs/screenshots/desempenho.png) |

| Tema claro "Porto" | No celular |
|---|---|
| ![Tema claro](docs/screenshots/claro.png) | <img src="docs/screenshots/celular.png" alt="Visão geral no celular" width="300"> |

**Risco:** a tela abre com uma frase em português corrente e três respostas (a maior
queda, o que acontece se o mercado virar e de onde vem o risco). Volatilidade, Sharpe,
VaR e beta continuam lá, um clique adiante.

| Resumo | Contra o mercado |
|---|---|
| ![Risco](docs/screenshots/risco.png) | ![Risco contra o mercado](docs/screenshots/risco-mercado.png) |

**Planejamento:** metas com sugestão de aporte e projeção por simulação.

| Metas e aporte | Projeção |
|---|---|
| ![Planejamento](docs/screenshots/planejamento.png) | ![Projeção](docs/screenshots/projecao.png) |

**Proventos e página do ativo:** o que já foi anunciado, o que se projeta e o que já
caiu na conta; e o preço de cada papel contra o preço médio, com as compras marcadas.

| Proventos | Ativo |
|---|---|
| ![Proventos](docs/screenshots/proventos.png) | ![Ativo](docs/screenshots/ativo.png) |

<details>
<summary>Mais telas: Brasil, EUA, Cripto, Renda Fixa, Mercado, Lançamentos e Alertas</summary>

| Brasil | EUA, em dólar |
|---|---|
| ![Brasil](docs/screenshots/brasil.png) | ![EUA](docs/screenshots/eua.png) |

| Cripto, por custódia | Renda Fixa |
|---|---|
| ![Cripto](docs/screenshots/cripto.png) | ![Renda Fixa](docs/screenshots/renda-fixa.png) |

| Mercado | Lançamentos |
|---|---|
| ![Mercado](docs/screenshots/mercado.png) | ![Lançamentos](docs/screenshots/lancamentos.png) |

| Alertas |
|---|
| ![Alertas](docs/screenshots/alertas.png) |

</details>

## Decisões técnicas de destaque

**Reconciliador de empréstimo de ativos B3.** O extrato de Movimentação da B3 mistura
pernas de custódia de empréstimo de ativos com negócios reais — uma devolução de
empréstimo precificada chega como `Transferência - Liquidação (Credito)` **com preço**,
indistinguível de uma compra. Sem tratamento, o preço médio replicado diverge do
gabarito da corretora. A solução (`app/services/lending.py`) colapsa eventos de
empréstimo em contratos (registro + linha de taxa dentro de uma janela de pareamento),
faz matching por (ticker, quantidade, ±3 dias) com no máximo uma perna por direção por
contrato, e descarta as pernas de custódia antes do import. Casos genuinamente
indecidíveis pelos arquivos viram warnings para adjudicação manual — fail-loud, nunca
heurística silenciosa.

**TWR com quebra a cada fluxo de caixa.** Retorno simples e Time-Weighted Return
divergem muito quando os aportes são concentrados; a plataforma calcula os dois e os
rotula honestamente (card de P&L = retorno simples; gráfico = TWR). O motor de TWR
(`app/services/history.py`) quebra o período a cada aporte/retirada e colapsa custódias
por ticker — o que torna transferências de custódia neutras no TWR por construção.

**TIR no destaque, TWR para comparar, retorno simples por transparência.** O número
de cabeçalho é a TIR anual (taxa única que leva cada aporte, na sua data, ao patrimônio
de hoje): é o que o dinheiro rendeu. O TWR continua sendo a régua contra índices,
porque ignora o tamanho da carteira — e por isso os dois se afastam quando a carteira
cresce muito ao longo do caminho (`app/services/irr.py`). Ao lado, a mesma sequência de
aportes aplicada no CDI responde "teria sido melhor deixar na renda fixa?". A variação
do mês é de mercado (Dietz modificado, sem aportes); a do patrimônio aparece embaixo.

**Proventos pela fonte oficial, projeção pelo próprio razão.** Os anunciados vêm do
suplemento público da B3, lido uma vez ao dia (`app/services/b3_dividends.py`); um
provento pago em parcelas mantém cada data de pagamento, e o que a B3 retira some no
dia seguinte. A projeção de 12 meses reescala o que cada ativo pagou pela quantidade de
hoje, sem contar desdobramento como aumento de posição. Só ativos da B3: não há agenda
gratuita e confiável para os EUA, então a tela diz isso em vez de inventar.

**De onde veio o resultado, com conta que fecha.** O ganho do período é repartido em
preço, vendas, proventos, dólar e custos, um ativo por vez e sobre os mesmos fluxos do
motor de retorno, então a soma das partes é o próprio ganho, por construção
(`app/services/attribution.py`). O que sobra de ajustes manuais do livro aparece em
linha própria, "sem explicação", em vez de ser diluído no preço: se essa linha crescer,
há um lançamento a conferir.

**Retorno real pela razão das taxas.** O desconto da inflação é a TIR da carteira
dividida pela TIR dos mesmos aportes corrigidos pelo IPCA, não a subtração das duas.

**Alocação-alvo que nunca sugere vender.** Metas por segmento (e, dentro dele, por
ativo); o aporte digitado vai primeiro para o mais abaixo da meta, e quando vários estão
abaixo todos terminam à mesma distância (`app/services/allocation.py`). Alertas de
preço, de desvio da meta, de proventos e de problemas nos dados aparecem uma vez, como
pop-up, quando a condição começa, e de novo só se ela parar e voltar.

**Projeção honesta com pouco histórico.** A simulação de longo prazo sorteia meses que
de fato aconteceram, e a fronteira eficiente respeita um teto por classe
(`app/services/planning.py`). O retorno esperado padrão é o estimador de Bayes-Stein
(Jorion, 1986), que aproxima as classes umas das outras: com dois anos de dados, a média
crua mandaria o dinheiro todo para a classe que subiu por último. Os valores futuros são
arredondados e a tela informa o tamanho da amostra.

**Conferência contra a nota da corretora.** O extrato da B3 não conta tudo: ele omite a
venda de uma ação que está emprestada e registra como "venda" uma simples saída para
empréstimo. Sem dinheiro no extrato da corretora, a venda não existiu; com dinheiro que
as compras do dia não explicam, falta uma. A correção entra como lançamento manual
marcado, e o razão mostra por padrão só o que o usuário de fato fez, com a contagem dos
ajustes ocultos (`app/services/adjustments.py`).

**Dados auditáveis contra a fonte oficial.** Fechamentos da B3 são conferíveis contra o
COTAHIST anual; o desdobramento vale no dia em que o preço muda, não no dia em que a B3
credita as cotas (senão a carteira mostra um −50% e um +100% que nunca aconteceram); a
importação tem prévia que roda o código real numa transação descartada (SAVEPOINT); a
Binance pode ser lida por API **somente leitura** — nunca permissão de negociar ou sacar.

**Arquitetura de cotações em camadas.** Request paths nunca fazem fetch ao vivo: só o
scheduler busca cotações (EUA/cripto/Tesouro a cada 5 min; B3 uma vez ao dia pelo
arquivo COTAHIST oficial, com fallback D-1..D-5 e staleness por sessão em data de São
Paulo). Falha de fonte degrada para a última cotação com `stale=true` — cada fonte
falha de forma independente sem derrubar a tela. Séries históricas são "des-ajustadas"
de splits para casar com quantidades as-traded, com verificação antes de gravar.

**Idempotência de importação.** Todo import passa por
`import_hash = sha256(source|date|ticker|operation|quantity|unit_price|seq)`, onde
`seq` desambigua linhas legitimamente idênticas no mesmo arquivo (três dividendos
iguais no mesmo dia entram todos). Reimportar o mesmo extrato não duplica nada;
reclassificar um ativo e reimportar recria as linhas com a classe corrigida sem
duplicar. Linhas importadas nunca são editadas — correções são transações manuais
adicionais, auditáveis.

**Fotos mensais que sabem quando ficaram velhas.** Cada mês encerrado guarda a impressão
digital dos lançamentos até o seu último dia. Corrigir ou apagar um lançamento antigo
refaz os meses afetados na passada seguinte; o mês corrente nunca é gravado, é calculado
a cada pedido.

**SQLite sem tela travada.** O banco roda em WAL, então o backup lê enquanto o agendador
grava. Os pedidos que abrem o banco esperam numa fila do próprio event loop, e não
ocupando threads, o que evita que uma tela com vários gráficos esgote o servidor
(`app/core/db.py`).

**Dinheiro nunca é float.** `Decimal` no Python, `NUMERIC` no banco, string no JSON,
`Intl.NumberFormat('pt-BR')` no frontend.

**Uma cor por categoria, validada por script em dois temas.** Só carteira e classe de
ativo têm cor (`src/lib/colors.ts` é a fonte única), e a cor é a mesma em todas as
telas. País, setor e moeda são neutros, com o nome ao lado. A paleta foi medida com
**todos** os pares, não só os vizinhos, contra daltonismo e contraste, nos temas escuro
("Ledger", grafite quente com latão) e claro ("Porto", azul com cartões creme), cada um
calibrado para a própria superfície. Verde e vermelho pertencem só a ganho e perda: um
VaR ou uma correlação negativa não são prejuízo e não usam essas cores. Os tokens
compilam para propriedades CSS, então trocar de tema não mexe em nenhum componente.

**Cada tela responde a uma pergunta.** A visão geral tem um número por cartão e nenhum
gráfico; o período é escolhido uma vez por tela, vale para tudo o que está nela e fica
no endereço (`#/risco?p=6M`). Alocação é barra, não rosca, porque comprimento se compara
e ângulo não. Listas abrem agrupadas e fechadas, a tabela troca de conjunto de colunas
em vez de rolar para o lado, e cada indicador tem um botão "i" com o que é, a conta e a
fonte, que funciona no toque.

**Dividend yield honesto entre moedas.** DY 12m = renda móvel de 12 meses ÷ valor de
mercado, **numerador e denominador na moeda nativa da posição** — o percentual vale
igual na visão BRL e na visão USD. Renda fixa não exibe DY por definição; grupos
agregam por média ponderada pelo valor de mercado.

**Cripto com custódia explícita.** O motor de posições indexa por `(ticker, custódia)`
— o mesmo ativo na exchange e em self-custody são posições distintas, movidas por uma
operação dedicada `custody_transfer` que preserva preço médio e não gera P&L.

**Tesouro Direto marcado a mercado** pela série de PU do CSV oficial do Tesouro
Transparente; renda fixa privada fica a custo com aviso na janela exibida.

**Seção Mercado: contexto, não gatilho.** Indicadores externos (Medo & Ganância,
preço/dominância do BTC, Múltiplo de Mayer, IBOV, S&P 500, VIX, DXY, Treasuries) com
uma regra editorial estrita: sem rótulo de compra/venda, sem "barato/caro" — cor
semântica só nas setas de variação. Cada fonte tem cache próprio e falha de forma
independente (mostra "—" sem derrubar a seção), com a fonte e a data sempre visíveis
no rodapé de cada card.

**Seção de risco construída sobre séries já existentes.** O motor
(`app/services/risk.py`) não recalcula nada do zero: consome o índice de TWR diário da
carteira e as cotações históricas já cacheadas. Entrega volatilidade anualizada,
Sharpe/Sortino contra o CDI, curva de drawdown com **magnitude e duração** (pico-ao-fundo
do pior episódio e dias em queda desde o último pico — rastreados separadamente, porque
o drawdown atual nem sempre é o pior), VaR histórico 95/99, VaR paramétrico e CVaR,
assimetria/curtose, betas contra IBOV e S&P 500, tracking error, HHI por posição/
instituição/segmento e **índice de diversificação** (volatilidade média ponderada dos
grupos ÷ volatilidade real da carteira — revela a concentração por correlação que um
HHI por peso não enxerga).

Por setor e sub-setor, a **contribuição de risco vem de uma decomposição de Euler da
variância** (soma exata de 100% entre os grupos), ao lado da volatilidade da cesta
ponderada e da correlação média intragrupo. Cenários de estresse (IBOV/S&P 500 −20%,
BTC −30%, dólar ±15%) aplicam o choque à exposição real de cada segmento usando o beta
do CAPM quando existe — e dizem explicitamente quando não existe, ou quando a janela de
beta disponível é mais longa que a janela de risco selecionada. Nenhum número aparece
sem as premissas ao lado.

**Renda fixa entra pela lente certa.** Vale a distinção que a classe do ativo sozinha não
faz: Tesouro Direto é marcado a mercado e participa normalmente de volatilidade,
correlação e contribuição de risco; renda fixa privada fica a custo e **é excluída de todo
cálculo baseado em preço** — volatilidade ou VaR sobre um papel que não é remarcado seria
risco fabricado. Ela ganha uma lente própria: concentração por indexador e por emissor.

**Duas grades, cada uma com sua razão.** O que mede o *caminho* do retorno
(volatilidade, Sharpe, Sortino, tracking error, vol móvel) roda em **dias corridos,
anualizado por ×365**: descartar fim de semana perderia retorno real de cripto, que
negocia sete dias por semana. Já a distribuição de perda de **um dia** (VaR, CVaR, VaR
paramétrico, assimetria, curtose) roda em **dias de negociação**, porque "um dia" em
relatório de risco é pregão por convenção — misturar sábados parados dilui o quantil e
fabrica cauda gorda. As duas contagens aparecem lado a lado no cabeçalho da seção.

**Toda série de risco sai do motor de patrimônio, nunca de preço bruto.** Ler o
fechamento direto erraria três coisas ao mesmo tempo: ignoraria proventos (um FII pode
mudar de sinal na janela de 1 ano), misturaria BRL e USD no mesmo eixo, e leria um
desdobramento como queda de 80%. As cestas de setor e os pontos do gráfico risco ×
retorno consomem a série de TWR diário que o próprio motor calcula por ticker — em BRL,
com proventos como fluxo e desdobramento aplicado à quantidade.

**Correlação em três recortes.** Matriz de Pearson dos retornos diários entre ativos
(com filtro manual), entre setores/sub-setores (cestas ponderadas por valor) e um
recorte automático das 10 maiores posições — mais beta, alfa de Jensen e correlação por
segmento (CAPM). Tudo computado localmente a partir das séries em cache, sem chamada
externa no request path.

## Rodando a demo

```bash
# 1. Backend (porta 8001) com banco novo
cd backend
uv sync
export APP_DATABASE_URL="sqlite:///$PWD/demo.db"
uv run alembic upgrade head
uv run uvicorn app.main:app --port 8001

# 2. Dados sintéticos (em outro terminal)
cd backend
uv run python scripts/generate_demo_data.py --dry-run     # inspecionar
uv run python scripts/generate_demo_data.py               # carregar via API
#    (carrega também metas de alocação e regras de alerta fictícias;
#    --planning-only refaz só essa parte numa demo existente)
#    Os preços vêm de scripts/demo_prices.json, fechamentos públicos.

# 3. Frontend (proxy apontando para a demo)
cd frontend
npm ci
API_PROXY_TARGET=http://localhost:8001 npx vite --port 5174
```

O scheduler busca cotações reais (COTAHIST, yfinance, Binance, PTAX) para os tickers
sintéticos na primeira execução — o dashboard fica "vivo" em 1–2 minutos.

## Estrutura

```
backend/
  app/
    api/          # routers FastAPI
    core/         # config (pydantic-settings), sessão de banco
    models/       # SQLAlchemy 2 (typed) + Alembic em ../alembic
    schemas/      # Pydantic v2
    parsers/      # um módulo por fonte: cei.py, avenue.py, binance.py
    services/     # portfolio engine, quotes, fx, lending, TWR, relatórios
    jobs/         # APScheduler (cotações, snapshot mensal, backup)
  scripts/
    generate_demo_data.py     # gerador dos dados fictícios desta demo
    refresh_demo_prices.py    # atualiza os fechamentos públicos usados por ele
    prerender_static_demo.py  # congela a API nos arquivos da página publicada
frontend/
  src/            # React + TS; client de API tipado em src/api
```

## O que ficou de fora da vitrine

A suíte de testes do projeto (quase 800 testes, vários contra extratos reais) não
acompanha a vitrine justamente por depender dessas fixtures. Os parsers estão no código
(`app/parsers/`), e a importação funciona ao rodar o projeto localmente; na página
publicada, que não tem servidor, o envio de arquivos fica desligado.
