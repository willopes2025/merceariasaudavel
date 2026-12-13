# Decisões da Mercearia Saudável

Leia antes de mexer. Cada linha é uma decisão já tomada; mudar exige combinar com o Wil.

## Sistema
- Sistema **novo e separado**: repositório próprio (willopes2025/merceariasaudavel), banco próprio.
- Base copiada do VISIO (que veio do Soul ERP): NestJS + Prisma + PostgreSQL, React, Docker + Caddy. **Sem Supabase.**
- Roda na VPS Hostinger dos outros sistemas, em mercearia.wideic.com.
- Uma loja, equipe pequena. A estrutura aceita outra loja no futuro.

## Clube e preço de membro
- Ser membro é **grátis**: cadastro com celular no caixa ou pelo app (`/app`).
- Todo membro tem um **código de cartão** de 6 caracteres (sem 0/O/1/I/L), único na loja; o caixa busca por ele.

## App do cliente (Fase 2a)
- Login do cliente = **celular + PIN de 6 números** (PIN fácil é recusado). Sem SMS/WhatsApp por enquanto:
  quando o WhatsApp entrar, vira código por WhatsApp para recuperar o PIN.
- Celular que a loja já conhece só vira conta no app com o **mesmo CPF da ficha**, ou se a ficha está vazia
  (sem compras e sem cashback). Fora isso, **código provisório do balcão** (gerado na ficha, mostrado uma vez).
- 5 PINs errados travam o login por 15 min. Trocar o PIN ou gerar código novo **derruba todos os logins**
  (versão do acesso no token).
- Token do cliente (`kind: cliente`, 90 dias) não abre rota da equipe, e o da equipe não abre o app.
- Rotas do app são `/v1/shop/:slug/...`; filtram sempre pela organização do slug ou do token.
- App das lojas (Play Store / App Store): embrulho (Capacitor/TWA) desta mesma página `/app`, numa etapa seguinte.
- Membro paga o **preço de membro** dos produtos que têm esse preço; os outros pagam o preço normal.
- Preço de membro nunca é maior que o preço normal.
- Cashback: % sobre o que foi **pago** (sem contar o cashback usado), só para membro.
  Validade e limite de uso por compra são configuráveis (Configurações › Clube).
- O saldo de cashback só muda pelo extrato (`moveCashback`); extrato não se altera nem se apaga.
- Venda cancelada: devolve o cashback usado e tira o ganho (só o que sobrou, se ela já gastou).

## Pedidos e preparo (Fase 2b)
- Pedido do app/totem **paga no caixa** (sem gateway por enquanto). O caixa recalcula na hora de cobrar;
  o valor do pedido é só estimativa. Cobrar trava o pedido (`FOR UPDATE`): ninguém cobra duas vezes.
- Pedido pago entra na fila; andar só para a frente (`na_fila → preparando → pronto → entregue`), e só
  se ninguém mexeu antes (duas telas abertas).
- Venda no balcão com preparado abre pedido já pago (configurável). Cancelar a venda cancela o pedido.
- Número do pedido volta a 1 todo dia (`tenant_sequence` com nome `order:AAAA-MM-DD`).
- Adicional da montagem custa igual para membro e não membro; insumo da opção baixa como `consumo`.
- Opção removida da montagem some; venda feita guarda nome e preço das escolhas (`sale_item.options`).
- Totem identifica membro por celular ou código do cartão, sem PIN (só dá o preço de membro, que é grátis).
- Painel de retirada é público: só número e primeiro nome.

## Campanhas e recompra (Fase 3a)
- Ordem da conta: preço (membro ou normal) → oferta (só se for menor) → desconto manual → cupom → cashback usado.
  `sale.discount` = manual + cupom (a NFC-e rateia); `coupon_discount` guarda a parte do cupom.
- Economia de membro e economia de oferta ficam separadas (`member_savings` × `promo_savings`).
- Cupom inválido não quebra o orçamento (mostra o motivo); na venda, recusa (`COUPON_INVALID`).
  A linha do cupom é travada na venda para o limite de usos não estourar. Venda cancelada devolve o uso.
- Cupom de aniversariante: vale no mês do aniversário, 1 vez por ano (a menos que diga outro limite).
- Cashback turbinado só para membro, soma ao do clube; com duas campanhas na mesma linha vale a maior.
- Campanha não se apaga (vendas apontam para ela): liga/desliga.
- Recompra: intervalo = mediana entre as compras da cliente (com 2+ compras, ignorando compras a menos de 3 dias);
  sem histórico, a duração do produto. Lista quem vence em até N dias ou atrasou até 45 dias (depois disso é "sumida").
- WhatsApp por link (wa.me) com a mensagem pronta; o disparo automático entra quando o WhatsApp for integrado.

## Inteligência de estoque (Fase 3b)
- Saída = venda + consumo do preparo − cancelamentos, no período; por dia = saída ÷ dias.
- Ponto de pedido = saída/dia × (prazo do fornecedor + 3 dias) + mínimo. Abaixo dele, sugere comprar até
  saída/dia × (prazo + folga) + mínimo, menos estoque e menos o já pedido (pedidos "enviado"), no múltiplo de compra.
- Sem fornecedor: prazo padrão 7 dias. Preparado não entra (compra-se o insumo).
- Curva ABC pelo valor movimentado: faturamento (revenda) ou custo consumido (insumo); A até 80%, B até 95%.
- Risco de vencer: lotes por validade; o que o ritmo atual não vende até a data conta como risco (lotes até 180 dias).
- Pedido recebido pode dar entrada no estoque (lote `PC<nº>` quando o produto controla lote) e atualiza o custo.

## Entrega (Fase 2c)
- Bairro é escolhido da lista (sem geolocalização): taxa, mínimo, grátis acima de e prazo por bairro.
- Pedido de entrega é pago na entrega: o caixa registra a venda com a forma que a cliente escolheu
  (o entregador recebe) e o pedido vai ao preparo. A taxa vem do pedido, não do que se digita no caixa.
- Taxa de entrega soma no total pago, não gera cashback, não pode ser paga com cashback e fica fora da
  NFC-e (a nota cobre as mercadorias; os pagamentos da nota são limitados ao total dos itens).
- Entrega só fecha depois do despacho (`saiu_entrega`); não aparece na TV de retirada.
- Entregador abre pelo link com token (32 hex); "link novo" troca o token. Ele só vê e fecha as entregas dele.

## Parceiros e kits (Fase 3c)
- Código do parceiro e código de cupom não podem coincidir (um digitado no caixa vale um só).
- Desconto do parceiro: para a cliente ligada a ele ou para quem digita o código. Não acumula com cupom de campanha; a comissão continua.
- Comissão = % sobre o pago em produtos (total − taxa de entrega), arredondada para baixo no centavo, gravada na venda (`partner_commission`).
- Código digitado liga a cliente ao parceiro só se ela ainda não tiver parceiro. Venda sem cliente com código gera comissão, mas não liga ninguém.
- Fechamento do mês (horário de Brasília) só para mês encerrado. Grava `partner_payout` (não se altera) e cria a conta a pagar. Depois de fechado, a lista mostra os números do fechamento.
- Portal do parceiro por link com token, sem login. Mostra só o primeiro nome das clientes. "Link novo" derruba o antigo.
- Kit só com produtos vendáveis (sem insumo). No app aparece só se todos os produtos estiverem no catálogo. O botão do carrinho some quando algum item exige escolher adicionais.

## Pagamento online (Fase 2d)
- Provedor: Mercado Pago. A chave fica só no `.env` do servidor, nunca no banco. Sem a chave, tudo desligado.
- O aviso (webhook) só traz o id do pagamento. O status sempre vem de uma consulta à API do Mercado Pago com a nossa chave. Assinatura `x-signature` conferida quando `MP_WEBHOOK_SECRET` está no `.env`.
- Sem aviso, a tela do pedido pergunta a cada 4 s e uma rotina confere a cada minuto. Nada depende só do webhook.
- Valor = mesma conta do caixa (`SalesService.estimate`), sem usar cashback. Pago com valor diferente (centavo a mais ou a menos) fica "divergente" e não vira venda.
- Venda automática exige caixa aberto: é registrada em nome de quem abriu o caixa. Sem caixa aberto não gera Pix.
- Um pedido com pagamento online aprovado não pode ser cobrado de novo no caixa (`ORDER_PAID_ONLINE`). Cobrado no caixa com Pix aberto: o Pix é cancelado. Se cair mesmo assim, é devolvido.
- Devolução antes de cancelar: se o Mercado Pago recusar a devolução, a venda (ou o pedido) não é cancelada.
- "Pix online" e "Cartão online" são formas de pagamento criadas sozinhas e não aparecem para escolher no caixa.
- Um pagamento do provedor vale para um registro só (índice único em provider + provider_payment_id).

## Loja online (Fase 2e)
- A vitrine é a mesma aplicação web (`/loja`). Os metadados de SEO são postos pelo servidor no index.html (o Google e o WhatsApp não rodam o app). Produto inexistente devolve o app normal.
- O fechamento do pedido acontece no app da cliente: um só checkout, igual para app e loja online (preço de membro, entrega, cupom, Pix/cartão).
- Origem = último clique com UTM/gclid/fbclid, válida por 30 dias. Sem parâmetro, vale o site que mandou a visita (se não houver origem guardada). Fica no cadastro (só a primeira) e em cada pedido.
- Pixel e GA4 só carregam com o "Aceitar" dos cookies. São ids públicos (não são segredo), guardados no banco.
- `robots.txt`: Google só na loja (`/loja`); o sistema da equipe e o app ficam de fora.

## Identidade visual
- Cores tiradas do arquivo da logo: terracota #B74733 (letras e parênteses) e laranja #E89823 (símbolo), sobre creme #FBF6EE, com texto em marrom café #2B1E18. Cinzas trocados por cinzas quentes (stone).
- Títulos em Fraunces (serifa suave, próxima do letreiro) e texto em DM Sans. As duas vêm instaladas no próprio sistema, sem depender do Google Fonts.
- Logo vetorizada do PNG original (`src/brand/logo-paths.ts`), separada em camadas para a animação. O símbolo inteiro é um caminho único (sem emendas).
- Abertura do login: cerca de 2,3 s, toca uma vez por aba. Toque ou tecla pula, e quem prefere menos movimento no aparelho vê a logo pronta.

## Produtos e estoque
- Tipos: **revenda**, **insumo** e **preparado** (shake, sorvete). Preparado não tem estoque:
  a venda baixa os insumos da ficha técnica.
- Quantidade com 3 casas (granel em kg). Produto em UN, CX ou PCT só vende inteiro.
- Produto com lote sai pelo **FEFO** (vence primeiro, sai primeiro). O que passar dos lotes
  sai "sem lote" e o saldo pode ficar negativo: venda sem estoque **avisa, não bloqueia**.
- O saldo só muda por movimentação (`applyStock`/`takeStock`/`putStock`); movimentação não se altera nem se apaga.
- Perda tem motivo (vencido, avaria, erro no preparo, degustação, consumo da equipe, furto, outro).
- A equipe do preparo lança perda e faz a contagem, mas não dá entrada nem acerta estoque.
- Contagem do fim do dia: a diferença vira movimentação "contagem" e entra nas perdas.

## Caixa e venda
- Um caixa aberto por loja. Sem caixa aberto não vende.
- O caixa manda só produto e quantidade: preço, desconto, cashback e total são do servidor.
- Só dinheiro passa do total (troco). O troco sai do pagamento em dinheiro.
- Desconto manual só com a permissão `sale.discount` (gerente e dona).
- Cancelar venda: estornos no caixa aberto agora; se houver NFC-e autorizada, ela é
  cancelada antes — se a SEFAZ recusar, a venda **não** é cancelada.

## Fiscal
- NFC-e pela Focus NFe, por loja. Nasce desligada; com "emitir sozinha" ligado, sai ao finalizar a venda.
- Desconto do caixa e cashback usado vão na nota como desconto, repartido entre os itens.
- Falha da nota nunca desfaz a venda: fica a mensagem e o botão de emitir na tela da venda.

## Metas, painel e TV
- Faturamento = total pago + cashback usado (o que a mercadoria valeu), sem as canceladas.
- Status da meta: verde no ritmo, amarelo um pouco atrás, vermelho longe. Perda de insumos é meta de máximo.
- TV abre por link com token, **sem login**, e nunca mostra dado de cliente; só o primeiro nome da equipe.
  Trocar o link derruba o antigo.

## Regras de código
- Datas "de hoje" com `todayBR()` (horário de Brasília). O servidor roda em UTC.
- Dinheiro somado em centavos. Total sempre calculado no servidor.
- Toda tabela nova: `tenant_id` + política de RLS na migração.
- Dentro de `$transaction(async (tx) => ...)` usar só `tx`.
- Toda entrega: `npm run e2e` passando antes de subir.

## Assistente
- Reaproveitado da Aritana (mesmo laço de ferramentas, cartões de confirmação, rotinas e voz); o que
  muda é o catálogo de ferramentas e os conjuntos de dados, escritos para a Mercearia.
- A IA nunca escreve SQL: escolhe conjunto, métricas, dimensões e filtros de listas fixas; valores e a
  organização vão como parâmetros; a consulta roda em transação só leitura com tempo máximo de 8 s.
- Toda ferramenta chama os mesmos serviços das telas e respeita a permissão de quem pergunta.
  Mandar mensagem e mexer em preço, campanha, compra ou financeiro sempre passa por confirmação,
  exceto no modo automático (liberado pela gestão) e e-mail para endereços autorizados na rotina.
- Rotinas e envios em lote rodam dentro do contexto de quem pediu (RLS por empresa vale também fora
  da requisição). Usuário desativado pausa as rotinas dele.
- Anexos ficam no banco (bytea), não em disco: o backup do Postgres já cobre.
- Chaves de IA, voz e SMTP só no `.env` do servidor; nada disso é editável pela tela.

## WhatsApp
- Um único ponto de envio (`WhatsappSender`) com provedores trocáveis: Z-API, Meta Cloud API, webhook
  genérico e teste. Tudo que sai é anotado na conversa (quem mandou: equipe, IA ou sistema).
- Entrada da Z-API protegida por segredo na URL (`WHATSAPP_INBOUND_SECRET`); da Meta, pela assinatura
  `X-Hub-Signature-256` com o segredo do app. Mensagem repetida pelo provedor não duplica (id externo único).
- O agente de IA só lê o catálogo público, as regras da loja e os dados da própria cliente; não altera nada
  além do carrinho por link e de chamar a equipe. Equipe respondendo pausa a IA naquela conversa.
- Carrinho por link guardado no servidor (não na URL) por 7 dias; produtos indisponíveis ficam de fora ao abrir.

## Contas a receber e DRE
- Recebíveis nascem dos movimentos de caixa (recebimento/estorno) de forma idempotente, sempre que o financeiro é
  consultado: nenhum fluxo de venda precisou mudar, e o histórico anterior também ganhou recebíveis.
- Taxa e prazo vêm da forma de pagamento no momento da venda; mudar as taxas recalcula só o que está em aberto.
- DRE por competência: venda pela data da venda; despesas pelo vencimento; mercadoria e insumos pagos ficam fora
  (o custo entra pelo CMV); cashback concedido é despesa de venda quando é gerado (o usado é forma de pagamento).
- DRE por caixa: entradas pelo dia em que o dinheiro caiu (líquido de taxa) e saídas pelo dia do pagamento.
- Por canal: custos e taxas de cada venda vão direto para o canal; perdas e despesas fixas são rateadas pela
  receita, e a tela marca o que é rateio.

## Plano de contas, contas financeiras e ponto
- O que vem das vendas continua calculado (não vira lançamento); o plano de contas classifica só o que é lançado.
  Grupo do DRE fica na conta; a hierarquia sai do código.
- Categoria antiga das contas a pagar foi mapeada para o plano na primeira consulta e continua aceita na API.
- Saldo de conta = saldo inicial + lançamentos a partir da data do saldo inicial. Recebíveis recebidos e contas pagas
  geram o lançamento sozinhos; desfazer o pagamento/recebimento apaga o lançamento.
- Ponto: a batida original é imutável (gatilho no banco); toda correção é um ajuste à parte com motivo e autor.
  PIN guardado com hash e trava de 5 tentativas. Cálculo de jornada reaproveitado da Aritana (com os testes).
- Varredura: RLS em `ai_usage` (única tabela com empresa sem isolamento), cabeçalhos de segurança, textos de ótica
  removidos e correção do formulário de contas a pagar (categoria padrão inválida).

## Conciliação, orçamento e disparos
- Conciliação não cria um segundo livro: cada linha do banco aponta para um lançamento do extrato do sistema. Lançar
  pela conciliação cria a conta a pagar (já paga) ou o recebimento avulso de verdade, para o DRE continuar certo.
- A chave da linha do extrato junta o FITID do banco com dia, valor e texto (há banco que repete ou omite o FITID).
- Orçamento é por linha do DRE (`acc_<id>` para conta do plano, ou a chave da linha calculada, como `cmv`), assim dá
  para orçar também o que vem das vendas.
- Disparo congela a lista na hora do envio e confere de novo, pessoa a pessoa, se ela ainda aceita mensagens.
- Correção: a recompra contava como dia seguinte toda venda feita depois das 18h (fuso aplicado duas vezes).

## Jogo do estilingue
- Página pública em `/jogo` (arquivo único em `apps/web/public/jogo`, sem login); a gestão fica em Crescer › Jogo do
  estilingue. A fase roda no celular, mas prêmio, estoque, chance e limite por celular são decididos no servidor.
- Quatro níveis fixos, um prêmio por nível. A cliente escolhe o nível pelo prêmio que quer e joga só esse; venceu, leva
  o prêmio dele (sem cair para o de outro nível). Nível com prêmio sem estoque aparece esgotado. Os prêmios nascem
  vazios: quem define é a Mercearia.
- A fase é sempre deitada e em tela cheia: no Android o jogo pede tela cheia e trava a orientação; no iPhone (que não
  deixa o site fazer isso) a fase é desenhada girada quando o celular está em pé. Formulários e prêmio seguem o celular.
- Dificuldade dos níveis foi calibrada por simulação de tiros (não com gente jogando); o painel mostra quantas
  tentaram e quantas venceram cada nível para ajustar tiros e mira.
- Com o presente ligado, o código do prêmio só aparece depois que a ganhadora informa nome e celular de outra pessoa.
  O sistema não manda mensagem para a presenteada: quem avisa é a ganhadora, pelo WhatsApp dela (link pronto).
  Cada celular só pode ter um presente esperando retirada, e ninguém presenteia o próprio número.
- Estoque é contado pelo nome atual do prêmio (trocar o nome zera a contagem). A equipe pode liberar um celular para
  jogar de novo. O tempo mínimo por nível só dificulta fraude simples, não é garantia.
- Participantes e presenteadas não entram no cadastro de clientes nem em disparos (a presenteada não deu aceite).
- A bateria `npm run e2e` não passa inteira com uma única configuração da API: controle, pagamento, iFood e suporte
  pedem variáveis de teste (TRAFFIC_SECRET, PUBLIC_URL, IFOOD_PROVIDER, HUB_*) e integrações pede que elas não existam.
