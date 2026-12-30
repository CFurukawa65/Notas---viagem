# Notas de Viagem

App de celular para lançar notas de despesa de viagem e gerar o relatório em PDF com as cópias das notas.

- Lê o QR code da NFC-e (cupom) no próprio celular, mesmo **sem internet**.
- Sem internet, a nota entra numa **fila de pendentes**. Quando a conexão volta, o app consulta a nota na SEFAZ e preenche os campos. Você só confere e salva.
- Se a SEFAZ não responder, ou a nota não tiver QR, a foto é lida pela OpenAI.
- Aceita PDF recebido por e-mail (por exemplo, a nota do hotel) como comprovante.
- Os dados ficam no celular. Backup no Google Drive pelo servidor.

O app tem duas partes:

| Parte | Onde fica | Para que serve |
| --- | --- | --- |
| App (esta pasta) | GitHub Pages | Abre e funciona sem internet, instalado na tela inicial |
| Servidor (`apps-script/`) | Google Apps Script | Consulta a SEFAZ, chama a OpenAI com a chave guardada em segredo, guarda backups no Drive |

## 1. Publicar o app no GitHub Pages

1. No repositório, abra **Settings > Pages**.
2. Em **Source**, escolha **Deploy from a branch**, branch **main**, pasta **/ (root)**, e salve.
3. Em 1 a 2 minutos o app fica em `https://cfurukawa65.github.io/Notas---viagem/`.

## 2. Criar o servidor no Apps Script

1. Abra [script.google.com](https://script.google.com) e crie um **Novo projeto**. Dê o nome "Notas de Viagem – servidor".
2. Apague o conteúdo de `Código.gs` e cole o conteúdo de [`apps-script/Code.gs`](apps-script/Code.gs).
3. Em **Configurações do projeto** (engrenagem), marque "Mostrar o arquivo de manifesto appsscript.json". Volte ao editor e cole em `appsscript.json` o conteúdo de [`apps-script/appsscript.json`](apps-script/appsscript.json).
4. Em **Configurações do projeto > Propriedades do script**, adicione:
   - `OPENAI_API_KEY` = sua chave da OpenAI (crie em platform.openai.com > API keys).
   - `USUARIO_claudio` = um código de acesso (veja o passo 6).
   - Opcionais: `OPENAI_MODEL` (padrão `gpt-5.4-mini`) e `LIMITE_DIA` (padrão 80 leituras por pessoa por dia).
5. Clique em **Implantar > Nova implantação**, tipo **App da Web**:
   - Executar como: **Eu**
   - Quem pode acessar: **Qualquer pessoa**
   - Autorize o acesso quando o Google pedir. Copie a **URL do app da Web** (termina em `/exec`).
6. No editor, escolha a função `gerarCodigo` e clique em **Executar**. O registro de execução mostra um código novo e o link pronto para configurar o app. Coloque o código na propriedade `USUARIO_<nome>`.

Na OpenAI, crie um projeto só para este app e defina um **limite de gasto mensal** (Settings > Limits).

Ao mudar o código do servidor depois, use **Implantar > Gerenciar implantações > Editar > Nova versão**, para a URL continuar a mesma.

## 3. Instalar no celular

1. Abra o link de configuração (o que a função `gerarCodigo` mostrou):
   `https://cfurukawa65.github.io/Notas---viagem/#srv=<URL do Apps Script>&cod=<código>`
   Ou abra o app normal e preencha URL e código em **Premissas > Servidor de leitura**. Toque em **Testar conexão**.
2. Instale:
   - **Android (Chrome):** menu ⋮ > **Instalar app** (ou Adicionar à tela inicial).
   - **iPhone (Safari):** botão Compartilhar > **Adicionar à Tela de Início**. No iPhone, use sempre pelo ícone: assim os dados não são apagados pelo Safari.
3. Abra uma vez com internet, para o celular guardar o app e as bibliotecas.

## 4. Trazer os lançamentos do app antigo

No app antigo, use **Baixar backup de todos** (aba Relatórios). No app novo, use **Importar backup (arquivo)**.

## Compartilhar com colegas

Para cada pessoa: rode `gerarCodigo`, crie a propriedade `USUARIO_<nome>` com o código e mande o link de configuração. Para revogar, apague a propriedade. As leituras usam a sua chave da OpenAI, com o limite diário por pessoa. Os backups de cada pessoa ficam no **seu** Drive, na pasta "Notas de Viagem – Backups/<nome>".

## Como funciona a leitura

1. O QR code é lido no celular. Ele traz a chave de acesso e a URL da SEFAZ do estado.
2. O servidor abre essa URL e lê a página da nota: estabelecimento, CNPJ, cidade, data e hora, valor e itens (para separar a água).
3. Se a página vier num formato diferente, a OpenAI lê o texto da página. Se a SEFAZ falhar, a OpenAI lê a foto.
4. NF-e modelo 55 (DANFE em folha A4) não tem QR code: no Android o app tenta ler o código de barras; os campos vêm da foto.

Para testar a leitura de um estado, cole a URL de um QR code real na função `testarSefaz` do Apps Script e execute.
Atualizado
