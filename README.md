# Semana

Controle financeiro pessoal em português, com HTML, CSS e JavaScript puro, sem framework. Firebase instalado via npm para autenticação e sincronização; esbuild gera arquivos estáticos e remove código não utilizado. O acesso começa na tela de login, com e-mail e senha, cadastro e recuperação de senha.

## Rodar

```sh
git clone https://github.com/Digoo0/semanal-control.git
cd semanal-control
npm install
npm start
```

Requer Node.js 22 ou superior. Abra http://localhost:4173. No PowerShell com scripts bloqueados, use `npm.cmd` no lugar de `npm`. Para os testes: `npm test`. `npm run build` gera `dist/`; `npm run preview` serve o build existente. Após mudar os arquivos de `src/`, execute `npm start` novamente ou refaça o build.

Há também um teste de interface opcional em `tests/browser-smoke.mjs`: requer o servidor local e uma instância isolada do Chrome com depuração na porta 9224. Ele usa e limpa o armazenamento dessa instância de teste; não o execute no seu perfil pessoal. O SDK real é inicializado sem sessão; login, recuperação de senha e gravações são simulados no teste, sem criar contas ou enviar e-mails reais.

## Orçamento por categoria

- Em Ajustes → Orçamento por categoria, você informa a **renda mensal** e a **porcentagem** de cada categoria de gasto (padrão: Custos fixos 30%, Conforto 20%, Metas 10%, Prazeres 20%, Investimentos 20%). A soma precisa dar 100%.
- Cada **ciclo** vai de um recebimento até a véspera do próximo. A cada ciclo, cada categoria recebe sua porcentagem da renda mensal, mesmo antes de o salário ser lançado.
- Gastos realizados no ciclo saem do limite da categoria; gastos agendados dentro do ciclo já aparecem como comprometidos.
- **Sobras e excessos acumulam**: o que sobrou (ou passou) de uma categoria vai para o ciclo seguinte.
- Ganhos têm um **destino**: "Dividir nas categorias" (padrão para ganhos fora da categoria Salário) aumenta o limite de cada categoria pelas porcentagens; "Tudo para X" vai inteiro para uma categoria; "Não distribuir" (padrão para Salário) não altera os limites, porque o salário já entra pela renda mensal.
- **Excesso é coberto pelas outras**: se uma categoria passa do limite, o excesso é descontado igualmente das demais no mesmo ciclo (as que zeram param de contribuir).
- **Só neste ciclo**: no diálogo do orçamento, a chave "Só neste ciclo" grava porcentagens que valem apenas até o próximo recebimento (ex.: um mês sem investir). Depois voltam as de sempre.
- Mudar a renda ou as porcentagens recalcula todos os ciclos desde o início do orçamento. Renomear ou excluir uma categoria leva junto a porcentagem e o destino dos ganhos.
- Contas da versão semanal: no primeiro acesso, o app mostra o orçamento e sugere para onde vai cada categoria antiga (Casa e Alimentação → Custos fixos; Transporte, Saúde e Outros → Conforto; Lazer → Prazeres). Ao ativar, um backup JSON é baixado e só a categoria dos gastos muda; saldo, valores e datas ficam iguais. O orçamento começa no ciclo atual. O formato salvo continua `version: 1`, então as regras do Firestore não mudam.

## Como o saldo funciona

- O menu separa Visão geral, Movimentações, Previsão e Configurações em telas próprias. Os endereços com `#overview`, `#transactions`, `#forecast` e `#settings` podem ser abertos diretamente, e os botões de voltar e avançar do navegador funcionam entre as telas.
- O saldo inicial representa o dinheiro que você já tem ao começar, sem duplicar esse valor como uma entrada.
- Movimentações podem ser agendadas para até 10 anos no futuro. Despesas que vencem até a véspera do próximo recebimento ficam reservadas agora; as seguintes são reservadas quando começa o ciclo do vencimento. Na data do vencimento a conta reduz o saldo total e deixa de ser reservada, sem descontar novamente do limite semanal. Entradas futuras só aumentam o saldo quando chega sua data.
- Quando as contas reservadas do ciclo superam o saldo total, o dinheiro livre fica em zero e o painel mostra quanto falta para cobri-las. Contas agendadas anteriormente recebem uma data de início da reserva quando o app atualizado é aberto.
- Centavos são inteiros; o excedente de arredondamento da divisão entre categorias vai para as primeiras da lista.
- O recebimento previsto é o primeiro dia de segunda a sexta do mês. Feriados **não são consultados automaticamente**: ajuste a data em Configurações. No Brasil, 02/11/2026 é um exemplo de ajuste necessário; informe a data em que seu pagamento realmente cairá.
- O recebimento previsto não cria uma entrada automática. Registre seu salário quando ele cair.
- A área de previsão mostra as próximas oito semanas ou seis meses, a partir do saldo de hoje, somando apenas os lançamentos futuros agendados. Salários e outras movimentações não registradas não são estimados. Edições e exclusões recalculam o histórico e a previsão.
- Os totais de entradas e saídas são do mês civil atual; o saldo disponível inclui todo o histórico.

## Lançamentos, painel e categorias

- A página de lançamentos (`#lancamentos`) filtra por período (mês, ano, tudo ou datas), busca, tipo, categorias, situação (realizado/agendado), gastos fixos e faixa de valor, com ordenação por data ou valor. O resumo do período compara os gastos com o período anterior. A lista filtrada pode ser exportada em CSV.
- **Painel**: indicadores (maior gasto, gasto médio, renda comprometida, agendados), gráfico de ganhos e gastos agrupado conforme o período e ritmo de gastos acumulado comparado ao período anterior (modos mês e ano).
- **Análise**: rankings por categoria, por descrição e maiores lançamentos, além dos gastos por dia da semana.
- As categorias de gasto e de ganho são editáveis em Ajustes → Categorias: adicionar, renomear (atualiza os lançamentos), reordenar e excluir (os lançamentos são movidos para outra categoria). Contas sem categorias personalizadas usam as padrão.
- Ajustes → "Apagar tudo e começar do zero" baixa um backup e reinicia o planejamento da conta.

## Login, dados e backup

A URL inicial abre o login. Quem já tem uma sessão válida nesta aba entra diretamente no painel depois que os dados são carregados. Sem autenticação, ou se não for possível carregar o planejamento, o painel permanece oculto. Sair da conta limpa os dados da interface e volta ao login.

Cada conta tem seu planejamento no Firestore, protegido pelas regras de acesso. Não há mais acesso ao painel em modo local sem login. Dados locais de versões anteriores não são importados automaticamente para uma conta; restaure um backup JSON pelas configurações depois de entrar.

Exporte backups em JSON para transferir ou preservar dados. Importar um backup substitui o histórico da conta após confirmação e exporta uma cópia dos dados anteriores.

## Firebase: semanal-control

O pacote `firebase` foi instalado via npm. Sua configuração web está em `src/firebase-config.js`; `src/firebase.js` inicializa o app com `initializeApp` de `firebase/app`. O módulo `src/cloud.js` usa Firebase Authentication (e-mail/senha) e Cloud Firestore Lite, que atende às leituras e transações desta versão com menos código que o SDK completo. Nenhuma configuração precisa ser colada na interface.

Antes do primeiro acesso à nuvem, confira no [console do projeto](https://console.firebase.google.com/project/semanal-control/overview):

1. Em Authentication → Sign-in method, habilite **E-mail/senha**.
2. Em Authentication → Settings → Authorized domains, adicione `localhost` para testes e **`digoo0.github.io`** para este GitHub Pages (apenas o domínio, sem caminho).
3. Crie um banco **Cloud Firestore padrão** e publique o conteúdo de `firestore.rules` na aba Regras. Ele permite acesso apenas ao UID do proprietário e valida o incremento da revisão de cada gravação. O arquivo `.firebaserc` já associa este projeto ao `semanal-control`, caso você prefira publicar somente as regras com o Firebase CLI (`firebase deploy --only firestore:rules`).
4. Acesse a URL do app e entre com e-mail e senha. Use **Criar conta** no primeiro acesso ou **Esqueci minha senha** para recuperação.

Essas opções do console ainda precisam ser conferidas na sua conta. A instalação local não habilita Authentication, cria o banco ou publica regras automaticamente.

Uma conta nova começa com saldo zero. A senha não é gravada pela aplicação; a sessão do Firebase permanece na aba/sessão do navegador. É necessário estar conectado para entrar, carregar e salvar. Falhas aparecem na interface e não são apresentadas como salvamentos bem-sucedidos.

As gravações usam transação e número de revisão: uma aba desatualizada não sobrescreve mudanças de outro dispositivo. Recarregue para buscar a versão atual. Não há sincronização de alterações em tempo real entre abas.

Para manter esta primeira versão simples, o histórico de cada usuário está em um documento (`users/{uid}/finance/budget`), sujeito ao limite de 1 MiB do Firestore. Para uso prolongado com muitos lançamentos, o próximo passo é separar os lançamentos em uma subcoleção e guardar resumos por ciclo. O cálculo local aceita até 10.000 lançamentos.

Configuração e referência oficiais: [SDK Web](https://firebase.google.com/docs/web/setup), [persistência de autenticação](https://firebase.google.com/docs/auth/web/auth-state-persistence), [regras de acesso por usuário](https://firebase.google.com/docs/rules/basics), [transações](https://firebase.google.com/docs/firestore/manage-data/transactions).

## GitHub e publicação

O código fica neste projeto e no GitHub. A hospedagem do app usa somente o GitHub Pages.

O repositório é [Digoo0/semanal-control](https://github.com/Digoo0/semanal-control). A raiz contém `src/`, `scripts/`, `tests/`, `package.json` e `package-lock.json`. O `.gitignore` exclui dependências, cache e arquivos gerados.

O workflow `.github/workflows/pages.yml` executa `npm ci`, os testes e `npm run build` a cada push na branch `main`, publicando **somente `dist/`** no GitHub Pages. Em **Settings → Pages → Build and deployment → Source**, use **GitHub Actions**. Não publique a raiz da branch `main`: ela contém o README e o código-fonte, não o app compilado.

Endereço: **https://digoo0.github.io/semanal-control/**. Os caminhos dos arquivos são relativos e funcionam nesse subdiretório. O backend continua sendo o projeto Firebase `semanal-control`.

`firebase.json` configura apenas as regras do Firestore. Não há publicação automática no Firebase Hosting. A configuração web do Firebase é usada no navegador; o isolamento dos dados depende das regras e do login. Não adicione arquivos de conta de serviço ao repositório ou front-end.

## Estrutura

- `src/budget.js`: datas, períodos, validação e regras financeiras, sem DOM.
- `src/app.js`: interface, tela de login, sessão e salvamento na conta.
- `src/firebase-config.js`: configuração web do projeto `semanal-control`.
- `src/firebase.js`: inicialização do app via pacote npm.
- `src/cloud.js`: integração com Authentication e Firestore.
- `scripts/build.mjs`: build estático, com SDK carregado sob demanda.
- `.github/workflows/pages.yml`: testes, build e publicação no GitHub Pages.
- `dist/`: arquivos gerados prontos para hospedagem estática.
- `tests/budget.test.mjs`: testes do cálculo em centavos, datas e histórico, incluindo a janela de 10 anos para agendamentos futuros.
- `server.mjs`: servidor estático local.

O visual usa fontes do sistema. O SDK Firebase é incluído no build e não depende de imports de uma CDN. O login e as gravações reais precisam ser validados depois de habilitar os serviços e publicar as regras no seu projeto.
