// As explicações dos indicadores, num lugar só. Cada uma responde o que é,
// de que período fala, como se calcula e de onde vêm os dados. Entram na
// tela pelo botão "i" (components/Info.tsx), que funciona com clique, toque
// e teclado; dica que só aparece com o mouse em cima não serve no celular.

export interface Term {
  title: string
  what: string
  period?: string
  formula?: string
  source?: string
}

const ENGINE = 'Lançamentos do Lastro e fechamentos diários (B3, yfinance, Binance, Tesouro), em reais.'
const FULL_GRID = 'Todos os dias da janela, fim de semana incluído: cripto rende todo dia.'
const TRADING_GRID = 'Só os dias de pregão da janela escolhida no topo.'

export const GLOSSARY = {
  tir: {
    title: 'TIR (taxa interna de retorno)',
    what: 'Quanto o seu dinheiro rendeu por ano. Leva em conta a data e o tamanho de cada aporte: dinheiro que entrou ontem quase não conta.',
    formula: 'A taxa anual que leva cada aporte e cada saída, na sua data, exatamente ao valor de hoje.',
    source: ENGINE,
  },
  twr: {
    title: 'TWR (retorno ponderado pelo tempo)',
    what: 'Quanto a estratégia rendeu, sem o efeito do tamanho e da data dos aportes. É a medida que se compara com CDI, IBOV e S&P 500.',
    formula: 'Retorno de cada dia, descontados os aportes do dia, multiplicados uns pelos outros.',
    source: ENGINE,
  },
  cdiMesmosAportes: {
    title: 'CDI, mesmos aportes',
    what: 'Quanto você teria se cada aporte e cada saída, nas mesmas datas e valores, tivesse ido para o CDI. É a comparação justa para a TIR.',
    formula: 'Cada fluxo corrigido pelo CDI do dia dele até hoje; a taxa é a TIR dessa carteira.',
    source: 'CDI diário do Banco Central. Bruto, sem imposto de renda.',
  },
  inflacao: {
    title: 'Descontada a inflação',
    what: 'Quanto o seu poder de compra cresceu (ou encolheu). Negativo quer dizer que o dinheiro rendeu menos do que os preços subiram.',
    formula: '(1 + TIR) ÷ (1 + TIR dos mesmos aportes corrigidos pelo IPCA) − 1. É uma divisão, não uma subtração.',
    source: 'IPCA mensal do IBGE, pelo Banco Central. O mês ainda não divulgado repete o último.',
  },
  patrimonio: {
    title: 'Patrimônio total',
    what: 'O que está investido mais o caixa parado nas corretoras. O caixa não entra em rentabilidade, risco nem metas, que medem só os investimentos.',
    formula: 'Posições a preço de mercado + caixa em reais + caixa em dólar pela PTAX.',
    source: 'Caixa: extratos das corretoras, na data da última importação, ou o saldo digitado.',
  },
  ganho: {
    title: 'Ganho total',
    what: 'Quanto os investimentos valem acima do que você pôs. Inclui valorização, vendas já feitas e proventos.',
    formula: 'Valor investido hoje − (compras − vendas − proventos recebidos).',
    source: ENGINE,
  },
  mercadoNoMes: {
    title: 'Mercado no mês',
    what: 'Quanto o mercado somou ou tirou desde o fim do mês passado, sem os aportes. Proventos contam como ganho.',
    formula: 'Valor investido hoje − valor no fim do mês anterior − aportes líquidos. A taxa divide pelo dinheiro em média investido (Dietz modificado).',
    source: ENGINE,
  },
  ultimaSessao: {
    title: 'Última sessão',
    what: 'A variação mais recente de cada mercado. Um dia não é resultado: está aqui só para situar.',
    period: 'B3 e Tesouro: último fechamento contra o anterior. EUA: o pregão mais recente contra o anterior, a cada 5 minutos com a bolsa aberta. Cripto: agora contra o fechamento anterior.',
  },
  desvioMeta: {
    title: 'Desvio da meta',
    what: 'Quanto da carteira teria de trocar de lugar para ficar exatamente na meta.',
    formula: 'Metade da soma dos desvios de cada segmento, sem o sinal. A tolerância é de 3 pontos percentuais.',
    source: 'Metas definidas em Planejamento.',
  },
  dy: {
    title: 'DY (dividend yield) de 12 meses',
    what: 'Quanto a renda dos últimos 12 meses representa do que os papéis valem hoje. Olha para trás: não promete a renda dos próximos.',
    formula: 'Dividendos, JCP e rendimentos dos últimos 12 meses ÷ valor de mercado atual, na moeda do ativo.',
    source: 'Proventos lançados. Renda fixa não entra.',
  },
  naoRealizado: {
    title: 'Resultado não realizado',
    what: 'Quanto a posição de hoje vale acima do que custou. Não inclui proventos nem o que já foi vendido.',
    formula: 'Valor de mercado − preço médio × quantidade.',
    source: 'Preço médio pela regra brasileira: compras fazem a média, vendas não a mudam.',
  },
  comProventos: {
    title: 'Resultado com proventos',
    what: 'O resultado em aberto mais tudo o que o ativo já pagou desde a primeira compra. Se parte foi vendida, os proventos dela continuam contando.',
    formula: '(Valor de mercado − custo) + proventos recebidos; o percentual é sobre o custo de hoje.',
    source: 'Proventos lançados, na moeda do ativo.',
  },
  yieldOnCost: {
    title: 'Renda sobre o custo (yield on cost)',
    what: 'Quanto a renda dos últimos 12 meses representa do que você pagou pelo ativo.',
    formula: 'Proventos dos últimos 12 meses ÷ custo da posição.',
  },
  distanciaMeta: {
    title: 'Distância da meta',
    what: 'Quanto o ativo pesa a mais ou a menos do que o alvo dele dentro do segmento.',
    source: 'Metas por ativo definidas em Planejamento.',
  },
  volatilidade: {
    title: 'Volatilidade anualizada',
    what: 'O quanto o retorno balança em torno da média, para cima e para baixo. Mede agito, não perda.',
    period: FULL_GRID,
    formula: 'Desvio-padrão dos retornos diários × √365.',
    source: ENGINE,
  },
  sharpe: {
    title: 'Índice de Sharpe',
    what: 'Quanto a carteira rendeu acima do CDI para cada ponto de oscilação. Negativo: rendeu menos que o CDI.',
    formula: 'Média diária do que rendeu acima do CDI, levada ao ano ÷ volatilidade.',
    source: 'CDI diário do Banco Central.',
  },
  sortino: {
    title: 'Índice de Sortino',
    what: 'Como o Sharpe, mas só conta como risco a oscilação para baixo.',
    formula: 'Média diária do que rendeu acima do CDI, levada ao ano ÷ desvio dos dias abaixo do CDI.',
    source: 'CDI diário do Banco Central.',
  },
  drawdown: {
    title: 'Queda desde o pico (drawdown)',
    what: 'Quanto a carteira ficou abaixo do seu ponto mais alto até ali. A maior é a pior queda da janela; a atual é onde você está agora.',
    period: 'O pico é procurado dentro da janela escolhida no topo.',
    formula: 'Índice de retorno (TWR) do dia ÷ maior valor anterior − 1. Aportes não disfarçam a queda.',
    source: ENGINE,
  },
  var95: {
    title: 'Perda de um dia ruim (VaR 95%)',
    what: 'Em 95 de cada 100 pregões a perda foi menor que esta. Em 5, foi igual ou maior.',
    period: TRADING_GRID,
    formula: 'O 5º percentil dos retornos diários da própria carteira. Em reais, aplicado ao patrimônio de hoje.',
    source: 'É o passado repetido: não limita o que pode acontecer.',
  },
  var99: {
    title: 'VaR 99%',
    what: 'Em 99 de cada 100 pregões a perda foi menor que esta. Em um ano são 2 ou 3 dias, então o número muda bastante com a janela.',
    period: TRADING_GRID,
    formula: 'O 1º percentil dos retornos diários.',
  },
  cvar: {
    title: 'CVaR 95% (perda média além do VaR)',
    what: 'Quando o dia é dos 5% piores, de quanto é a perda em média.',
    period: TRADING_GRID,
    formula: 'Média dos retornos iguais ou piores que o VaR 95%.',
  },
  varParametrico: {
    title: 'VaR paramétrico 95%',
    what: 'O mesmo VaR supondo que os retornos seguem a curva normal. Se o histórico for maior, os dias ruins são piores do que a curva prevê.',
    period: TRADING_GRID,
    formula: 'Média − 1,645 × desvio-padrão dos retornos diários.',
  },
  beta: {
    title: 'Beta',
    what: 'Quanto a carteira costuma andar quando o índice anda 1%. Beta 0,4: numa queda de 10% do índice, ela cai perto de 4%.',
    period: 'A janela escolhida no topo. Nos cenários, pelo menos 6 meses.',
    formula: 'Covariância com o índice ÷ variância do índice.',
  },
  alfa: {
    title: 'Alfa',
    what: 'O que rendeu além do que o beta explica. Positivo: mais do que o risco de mercado justificaria.',
    formula: 'Retorno − [taxa livre de risco + beta × (índice − taxa livre de risco)], ao ano.',
  },
  correlacao: {
    title: 'Correlação',
    what: 'O quanto dois retornos andam juntos: 1 é sempre na mesma direção, 0 é sem relação, −1 é sempre ao contrário.',
    formula: 'Covariância dos retornos diários ÷ produto dos desvios.',
  },
  trackingError: {
    title: 'Tracking error',
    what: 'O quanto o retorno da carteira se afasta do índice de um período para o outro. Alto quer dizer diferente, não pior.',
    formula: 'Desvio-padrão da diferença de retorno contra o índice, ao ano.',
  },
  posicoesEfetivas: {
    title: 'Número efetivo de posições',
    what: 'A quantas posições de tamanho igual a sua carteira equivale. Muito abaixo do número real: poucas posições mandam.',
    formula: '1 ÷ soma dos pesos ao quadrado (HHI).',
    source: 'BTC em corretora e em carteira fria conta como um ativo só.',
  },
  hhiInstituicao: {
    title: 'HHI por instituição',
    what: 'Concentração em corretoras e carteiras. 1,0 é tudo em uma só; 0,25 equivale a quatro iguais.',
    formula: 'Soma dos pesos de cada instituição ao quadrado.',
  },
  diversificacao: {
    title: 'Índice de diversificação',
    what: 'Quanto o risco cai por os grupos não andarem juntos. 1,0 é nenhum benefício; quanto maior, melhor.',
    formula: 'Média das volatilidades dos setores, pelo peso ÷ volatilidade da carteira.',
  },
  exposicaoUsd: {
    title: 'Exposição direta ao dólar',
    what: 'Quanto do patrimônio está em papéis cotados em dólar (EUA). Cripto é cotada em reais aqui e não entra, embora também siga o dólar.',
    formula: 'Valor das posições em dólar ÷ patrimônio.',
  },
  assimetria: {
    title: 'Assimetria',
    what: 'Para que lado ficam os dias extremos. Negativa: os piores dias são mais fortes que os melhores.',
    period: TRADING_GRID,
  },
  curtose: {
    title: 'Curtose',
    what: 'Com que frequência aparecem dias muito fora do comum. Zero é o da curva normal; positiva quer dizer mais dias extremos.',
    period: TRADING_GRID,
  },
  estresse: {
    title: 'Perda nos cenários',
    what: 'Quanto a carteira mudaria hoje se o choque acontecesse de uma vez, mexendo só na parte exposta a ele. Numa crise real vários acontecem juntos.',
    formula: 'Valor exposto × beta daquela parte × choque.',
    source: 'Beta de cada carteira contra o seu índice; 1,0 quando não há histórico.',
  },
  contribuicaoRisco: {
    title: 'Parte do risco',
    what: 'Quanto de toda a oscilação da carteira vem de cada grupo. Maior que a parte do dinheiro: ele pesa mais do que parece. Negativa: amortece o resto.',
    formula: 'Peso × covariância do grupo com a carteira ÷ variância da carteira. As partes somam 100%.',
    source: 'Renda fixa privada fica de fora, porque não tem preço de mercado.',
  },
  capturaAlta: {
    title: 'Captura de alta',
    what: 'Nos meses em que o índice subiu, que parte da alta a carteira pegou. Quanto maior, melhor.',
    period: 'Meses completos; pede 12 ou mais.',
    formula: 'Média geométrica da carteira nesses meses ÷ a do índice.',
  },
  capturaBaixa: {
    title: 'Captura de baixa',
    what: 'Nos meses em que o índice caiu, que parte da queda a carteira tomou. Quanto menor, melhor; negativa quer dizer que ela subiu.',
    period: 'Meses completos; pede 12 ou mais.',
    formula: 'Média geométrica da carteira nesses meses ÷ a do índice.',
  },
  mesesVencidos: {
    title: 'Meses acima do índice',
    what: 'Em que parte dos meses a carteira rendeu mais que o índice (batting average).',
    period: 'Meses completos; pede 12 ou mais.',
  },
  retornoAtivo: {
    title: 'Retorno ativo',
    what: 'Quanto a carteira rendeu por ano a mais, ou a menos, que o índice.',
    formula: 'Retorno anualizado da carteira − o do índice.',
  },
  informationRatio: {
    title: 'Information ratio',
    what: 'Se se afastar do índice compensou: retorno a mais para cada ponto de diferença.',
    formula: 'Retorno ativo ÷ tracking error.',
  },
  preco: {
    title: 'Preço',
    what: 'A variação de preço, no período, do que você ainda tem.',
    formula: 'O que sobra do ganho depois de proventos, dólar, vendas e custos.',
  },
  proventosRecebidos: {
    title: 'Proventos',
    what: 'Dividendos, JCP e rendimentos recebidos no período, pelo dólar do dia quando pagos em dólar.',
  },
  dolar: {
    title: 'Dólar',
    what: 'O efeito do dólar sobre o que é cotado em dólar (EUA). Cripto é cotada em reais aqui, então o dólar dela está dentro do preço.',
    formula: 'Valor em reais do dia anterior × variação da PTAX, dia a dia.',
    source: 'PTAX de fechamento do Banco Central.',
  },
  vendas: {
    title: 'Vendas',
    what: 'O resultado do que foi vendido no período. Conta a partir do valor que o papel tinha no começo dele, ou da compra, se veio depois; por isso em 12 meses difere do lucro sobre o preço médio.',
    formula: 'Quantidade vendida × (preço da venda − custo dentro do período).',
  },
  custos: {
    title: 'Custos',
    what: 'Corretagem e taxas gravadas nos lançamentos. A corretagem das operações na B3 não vem no extrato dela, então não está aqui.',
  },
  semExplicacao: {
    title: 'Sem explicação',
    what: 'O que o mercado não explica: ajustes do livro (empréstimo de ações, arredondamento) lançados a um preço diferente do fechamento do dia. Se crescer, há lançamento a conferir.',
  },
  faixaProjecao: {
    title: 'Faixa provável',
    what: 'De cada 10 simulações, 8 terminam dentro da faixa, 1 acima e 1 abaixo. A linha do meio é a que divide as simulações em duas metades. Não é previsão: é o que sai das premissas ao lado.',
    formula: '5.000 caminhos sorteando meses reais da carteira, com a média ajustada ao retorno esperado.',
  },
  retornoEsperado: {
    title: 'Retorno esperado',
    what: 'Quanto se supõe que a carteira renda por ano. O padrão puxa a média do seu histórico para perto da carteira de menor oscilação, porque pouco histórico exagera quem foi bem e quem foi mal.',
    formula: 'Encolhimento de Bayes-Stein sobre a média de cada classe.',
  },
  deUmaVez: {
    title: 'De uma vez ou em parcelas',
    what: 'Para cada dia do histórico, compara investir tudo naquele dia com dividir em parcelas mensais iguais, deixando o que espera rendendo CDI. A porcentagem é em quantos desses dias investir de uma vez terminou na frente.',
  },
  fronteira: {
    title: 'Fronteira eficiente',
    what: 'As combinações das cinco classes que dão o maior retorno esperado para cada nível de oscilação. Muda bastante com as premissas de retorno: serve para comparar caminhos, não para seguir à risca.',
    formula: 'Todas as combinações de 2,5 em 2,5 pontos, sem alavancagem e com teto por classe.',
  },
  minimaVariancia: {
    title: 'Mínima variância',
    what: 'A combinação que menos oscilou, qualquer que seja o retorno.',
  },
  paridadeRisco: {
    title: 'Paridade de risco',
    what: 'A combinação em que cada classe contribui com a mesma parte da oscilação da carteira.',
  },
} satisfies Record<string, Term>

export type TermKey = keyof typeof GLOSSARY
