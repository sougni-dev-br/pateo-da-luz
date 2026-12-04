import crypto from "node:crypto";
import { prisma } from "../../../../config/database.js";
import { CANAIS_FATURADOS, canalDoWebhook } from "./noventa-nove-canais.js";
import type { Prisma } from "@prisma/client";
import { safeErrorMessage } from "../../../../shared/http-error.js";

// Webhook receiver do 99 Food (DiDi Food).
//
// Enquanto 99 Food OpenAPI não expõe endpoint pra LISTAR pedidos, o
// contrato é receber cada evento por webhook e agregar. Este arquivo
// é o parse+persist idempotente.
//
// Eventos esperados (do YAML, seção Order + Item):
//   - novo pedido recebido (event=orderCreated ou similar)
//   - status muda (confirmed, ready, delivered, cancelled)
//   - upload de menu completou (event=uploadMenuTaskStatus)
//
// A doc HTML descreve o formato exato do envelope e da assinatura HMAC —
// que ainda não confirmei. Este service trata o payload principal
// (OrderModel) e ignora eventos desconhecidos com log — melhor perder
// evento do que persistir garbage.

// Envelope REAL do webhook (validado via sandbox 2026-07-13):
//   {
//     type: "orderNew" | "orderStatusChanged" | ...,   // NÃO é "event"
//     app_id: number (long),
//     app_shop_id: string,
//     timestamp: number,             // unix seconds
//     data: {
//       order_id: number,
//       order_info: OrderModel,       // pedido fica DENTRO de data.order_info
//       ...
//     }
//   }
// Assinatura (sign) não observada no sandbox — pode vir em header ou
// só em prod. TODO: confirmar em prod real com pedido de cliente.
// shop_id: vem dentro de data.order_info.shop.shop_id.

export type WebhookEnvelope = {
  // Campos observados no sandbox 2026-07-13
  type?: string;
  app_id?: string | number;
  app_shop_id?: string;
  timestamp?: number;
  data?: {
    order_id?: string | number;
    order_info?: OrderCallbackPayload;
    // Fallback pra outros tipos de callback
    [key: string]: unknown;
  };
  // Fallbacks pra variações do contrato (documentação antiga usava event)
  event?: string;
  shop_id?: string | number;
  sign?: string;
};

export type OrderCallbackPayload = {
  order_id?: string | number;
  status?: number;
  shop_accept_status?: number;
  order_index?: number;
  create_time?: number;
  pay_time?: number;
  complete_time?: number;
  cancel_time?: number;
  pay_type?: number;
  delivery_type?: number;
  country?: string;
  timezone?: string;
  price?: {
    order_price?: number;
    real_price?: number;
    real_pay_price?: number;
    delivery_price?: number;
    shop_paid_money?: number;
    refund_price?: number;
    currency?: string;
    items_discount?: number;
    delivery_discount?: number;
    customer_need_paying_money?: number;
    others_fees?: {
      small_order_price?: number;
      total_tip_money?: number;
      service_price?: number;
      coupon_discount?: number;
    };
  };
  shop?: {
    shop_id?: string | number;
    app_shop_id?: string;
    shop_name?: string;
    shop_addr?: string;
  };
  order_items?: unknown[];
  promotions?: unknown[];
};

export type WebhookResult = {
  event: string;
  handled: boolean;
  reason: string;
  saleId: string | null;
};

// Verificação da assinatura do callback DiDi.
//
// Algoritmo confirmado em developer-food.99app.com > Food > Authentication
// & Signature Mechanism (2026-07-13):
//
//   signStr    = {POST BODY Raw} + {APP SECRET}   // concatenação simples
//   checkSign  = MD5(signStr)                     // hex, lowercase
//   sinal chega no header HTTP `didi-header-sign`
//
// Regras que aplicamos:
//   - Se veio header `didi-header-sign`: valida contra MD5(rawBody + secret).
//     Se não bater → rejeita (retorna false).
//   - Se NÃO veio header: aceita com warning. Isso cobre o sandbox
//     (confirmado em 2026-07-13: sandbox não assina). Em produção real,
//     se algum callback vier sem header, log ajuda a diagnosticar.
//
// rawBody é o corpo textual original — NÃO o objeto reserializado. O
// route que chama este helper precisa capturar o Buffer bruto via
// express.raw() antes de fazer o JSON.parse, caso contrário a ordem de
// chaves e whitespace vão diferir e o MD5 nunca vai bater.
export function verifyWebhookSignature(
  headerSign: string | null,
  rawBody: string,
  appSecret: string
): { valid: boolean; reason: string } {
  if (!headerSign) {
    return {
      valid: true,
      reason: "sem didi-header-sign — aceito (esperado em sandbox; em produção real, logar caso frequente)"
    };
  }
  if (!appSecret) {
    return { valid: false, reason: "credencial 99 sem app_secret — impossível validar" };
  }
  const expected = crypto.createHash("md5").update(rawBody + appSecret, "utf8").digest("hex");
  if (expected.toLowerCase() === headerSign.toLowerCase()) {
    return { valid: true, reason: "assinatura MD5(rawBody+appSecret) confere" };
  }
  return {
    valid: false,
    // NAO inclui o valor esperado (nem um pedaco): com 12 hex de MD5(corpo+segredo) um chamador
    // anonimo teria um oraculo para tentar descobrir o segredo offline.
    reason: "assinatura invalida"
  };
}

// Interruptor de política: com NOVENTA_NOVE_WEBHOOK_EXIGE_ASSINATURA=true, evento SEM assinatura (ou sem credencial para
// validar) é recusado. Desligado por padrão: o sandbox da 99 não assina, e ligar sem saber se a produção assina derrubaria
// pedidos reais. Ligue só depois de ver "assinatura OK" nos logs e nenhum "SEM assinatura" com tráfego real.
export function webhookExigeAssinatura(env: NodeJS.ProcessEnv): boolean {
  return env.NOVENTA_NOVE_WEBHOOK_EXIGE_ASSINATURA === "true";
}

// PriceModel vem em cents (menor denominação). Convertemos pra BRL
// dividindo por 100. Currency guarda pra auditoria.
function centsToDecimal(cents: number | undefined): number {
  if (typeof cents !== "number" || !Number.isFinite(cents)) return 0;
  return Math.round(cents) / 100;
}

function unixToDate(unixSeconds: number | undefined): Date | null {
  if (typeof unixSeconds !== "number" || !Number.isFinite(unixSeconds) || unixSeconds <= 0) return null;
  return new Date(unixSeconds * 1000);
}

// Devolve os valores de shop_id que podem estar gravados em
// DeliveryStore.shopIdRemote: o arredondado (como o JSON.parse entregou) e,
// quando recuperavel do texto original, o exato. Mesmo problema e mesma
// tecnica de exactOrderId — so substitui quando o literal do texto ARREDONDA
// para o valor recebido, senao seria chute.
export function shopIdCandidates(bruto: string | number | undefined, rawBody: string): string[] {
  if (bruto === undefined || bruto === null) return [];
  // O corpo é JSON público sem validação: só texto ou número vira candidato (um objeto viraria filtro do Prisma).
  if (typeof bruto !== "string" && typeof bruto !== "number") return [];
  if (typeof bruto === "string") return bruto.length <= LIMITE_DO_ID_DE_LOJA ? [bruto] : [];

  const arredondado = String(bruto);
  if (Number.isSafeInteger(bruto)) return [arredondado];

  const candidatos = new Set<string>([arredondado]);
  for (const m of rawBody.matchAll(/"shop_id"\s*:\s*"?(\d{10,25})"?/g)) {
    if (String(Number(m[1])) === arredondado) candidatos.add(m[1]);
  }
  return [...candidatos];
}

// Ids de loja da 99 são curtos (19 dígitos o shop_id); acima disso é lixo ou tentativa de abuso.
const LIMITE_DO_ID_DE_LOJA = 200;

async function findStoreForCallback(
  envelope: WebhookEnvelope,
  orderInfo: OrderCallbackPayload | null,
  rawBody: string
) {
  const bruto = orderInfo?.shop?.shop_id ?? envelope.shop_id;
  // O shop_id tem 19 digitos e sofre o MESMO arredondamento do order_id (ver
  // exactOrderId abaixo). Enquanto os dois lados estavam arredondados o match
  // funcionava por acidente; desde que "Sincronizar lojas da 99" passou a
  // gravar o shop_id exato vindo de /v1/shop/shop/list, comparar o arredondado
  // com o exato nao casa mais. Recupera os digitos do texto original.
  //
  // Aceita os DOIS: o exato e o arredondado. Ha lojas gravadas antes do
  // "Sincronizar lojas da 99" que ainda tem o valor arredondado no banco, e
  // elas precisam continuar casando ate serem reconciliadas.
  const candidatosRemote = shopIdCandidates(bruto, rawBody);
  // Só texto: se vier um objeto (`{ "startsWith": "" }`), o Prisma o tomaria como filtro e casaria com qualquer loja.
  const appShopId = [envelope.app_shop_id, orderInfo?.shop?.app_shop_id]
    .find((v): v is string => typeof v === "string" && v.length > 0 && v.length <= LIMITE_DO_ID_DE_LOJA) ?? null;

  if (candidatosRemote.length > 0) {
    const byRemote = await prisma.deliveryStore.findFirst({
      where: { platform: "NOVENTA_NOVE", shopIdRemote: { in: candidatosRemote } }
    });
    if (byRemote) return byRemote;
  }
  if (appShopId) {
    const byApp = await prisma.deliveryStore.findFirst({
      where: { platform: "NOVENTA_NOVE", externalId: appShopId }
    });
    if (byApp) {
      // Grava o melhor candidato: o recuperado do texto original quando
      // existe (sempre o ultimo do Set, ja que o arredondado entra primeiro),
      // nunca o arredondado quando ha alternativa exata.
      const melhorCandidato = candidatosRemote.length > 1
        ? candidatosRemote[candidatosRemote.length - 1]
        : candidatosRemote[0];
      if (melhorCandidato && !byApp.shopIdRemote) {
        await prisma.deliveryStore.update({
          where: { id: byApp.id },
          data: { shopIdRemote: melhorCandidato }
        });
      }
      return byApp;
    }
  }
  return null;
}

// O order_id da 99 Food tem 19 digitos (ex.: 5764683989109508881) e passa de
// Number.MAX_SAFE_INTEGER (9.007.199.254.740.991). Como o webhook chega em JSON com o
// campo NUMERICO, o JSON.parse ja arredonda antes de qualquer codigo nosso rodar:
// 5764683989109508881 vira 5764683989109509000. String() depois disso so preserva o
// estrago.
//
// Consequencia medida em producao: o mesmo pedido entrava DUAS vezes, porque o sync
// financeiro grava o id intacto (string) e o webhook gravava o arredondado, e a chave
// unica (deliveryStoreId, externalOrderId) enxergava dois pedidos diferentes. De
// 27/08 a 11/09/2026 isso gerou 297 vendas fantasma, R$ [valor] de receita inflada.
// Confronto que revelou: somando so os canais DELIVERY/DELIVERY_REFUND, os quatro
// repasses da plataforma batem ao centavo; com as fantasmas, nao batem.
//
// O corpo textual original chega aqui em rawPayload (guardado pelo verify() do
// express.json para a validacao HMAC). Dele da para recuperar os digitos exatos.
// So substitui quando o literal do texto ARREDONDA para o valor que recebemos —
// sem esse teste seria chute.
function exactOrderId(order: OrderCallbackPayload, rawPayload: unknown): string | null {
  const parsed = order.order_id;
  if (parsed === undefined || parsed === null) return null;
  if (typeof parsed === "string") return parsed;
  if (Number.isSafeInteger(parsed)) return String(parsed);

  const raw = typeof rawPayload === "string" ? rawPayload : null;
  if (!raw) return String(parsed);

  const alvo = String(parsed);
  for (const m of raw.matchAll(/"order_id"\s*:\s*"?(\d{10,25})"?/g)) {
    if (String(Number(m[1])) === alvo) return m[1];
  }
  return alvo;
}

async function persistOrderCallback(
  storeId: string,
  order: OrderCallbackPayload,
  rawPayload: unknown
): Promise<{ saleId: string | null; confirmadaPelaApi: boolean }> {
  const externalOrderId = exactOrderId(order, rawPayload);
  if (!externalOrderId) return { saleId: null, confirmadaPelaApi: false };

  const orderDate = unixToDate(order.create_time) ?? unixToDate(order.pay_time) ?? new Date();
  const price = order.price ?? {};
  const others = price.others_fees ?? {};

  const grossAmount = centsToDecimal(price.order_price);
  const deliveryFeeAmount = centsToDecimal(price.delivery_price);
  const promotionAmount = centsToDecimal(price.items_discount) + centsToDecimal(others.coupon_discount);

  // Comissão 99 Food: DiDi não expõe via callback. Estimativa pelo % contratual
  // configurado em NoventaNoveCredential.commissionPercent (0 = desligado).
  // Se ninguém configurou %, usa a heurística antiga (gross - real - promo -
  // delivery) que fica 0 quando real ≈ gross (típico no sandbox).
  const cred = await prisma.noventaNoveCredential.findFirst({ where: { active: true } });
  const commissionPercent = cred ? Number(cred.commissionPercent) : 0;
  const noventaNoveFeeAmount = commissionPercent > 0
    ? Math.round(grossAmount * commissionPercent) / 100
    : Math.max(0, grossAmount - centsToDecimal(price.real_price) - promotionAmount - deliveryFeeAmount);
  const netAmount = Math.max(0, grossAmount - noventaNoveFeeAmount - promotionAmount - deliveryFeeAmount);

  const data: Prisma.NoventaNoveSaleUncheckedCreateInput = {
    deliveryStoreId: storeId,
    externalOrderId,
    orderDate,
    competenceYear: orderDate.getFullYear(),
    competenceMonth: orderDate.getMonth() + 1,
    grossAmount,
    noventaNoveFeeAmount,
    promotionAmount,
    deliveryFeeAmount,
    netAmount,
    paymentMethod: order.pay_type !== undefined ? String(order.pay_type) : null,
    // O corpo do webhook e publico: um delivery_type igual a um canal de faturamento NAO pode virar
    // receita (ver noventa-nove-canais.ts).
    channel: canalDoWebhook(order.delivery_type),
    rawPayload: rawPayload as Prisma.InputJsonValue
  };

  // Venda que a API FINANCEIRA ja confirmou (canal de faturamento) e a fonte da verdade: o webhook,
  // que e publico, nao a reescreve (valores, canal e payload). A protecao e ATOMICA: o criar falha
  // com P2002 se a venda existe, e o atualizar leva a condicao no proprio WHERE ("canal nulo ou nao
  // faturado"), entao uma confirmacao da API entre uma leitura e a escrita nao e atropelada.
  const chave = { deliveryStoreId: storeId, externalOrderId };
  try {
    const criada = await prisma.noventaNoveSale.create({ data });
    return { saleId: criada.id, confirmadaPelaApi: false };
  } catch (error: unknown) {
    if ((error as { code?: string } | null)?.code !== "P2002") throw error;
  }

  const atualizadas = await prisma.noventaNoveSale.updateMany({
    where: { ...chave, OR: [{ channel: null }, { channel: { notIn: [...CANAIS_FATURADOS] } }] },
    data: {
      orderDate: data.orderDate,
      competenceYear: data.competenceYear,
      competenceMonth: data.competenceMonth,
      grossAmount: data.grossAmount,
      noventaNoveFeeAmount: data.noventaNoveFeeAmount,
      promotionAmount: data.promotionAmount,
      deliveryFeeAmount: data.deliveryFeeAmount,
      netAmount: data.netAmount,
      paymentMethod: data.paymentMethod,
      channel: data.channel,
      rawPayload: data.rawPayload
    }
  });
  const atual = await prisma.noventaNoveSale.findUnique({
    where: { deliveryStoreId_externalOrderId: chave },
    select: { id: true }
  });
  return { saleId: atual?.id ?? null, confirmadaPelaApi: atualizadas.count === 0 && atual !== null };
}

// Aviso (com limite de uma vez por janela) de que um evento foi aceito SEM assinatura. Sem isto o log
// so mostra os eventos assinados ("assinatura OK"), e da para saber se a 99 assina em producao
// apenas pela ausencia de linhas. Com o aviso, a duvida se responde olhando o log do servidor.
const JANELA_AVISO_SEM_ASSINATURA_MS = 10 * 60 * 1000;
let ultimoAvisoSemAssinatura = 0;
function avisarSemAssinatura(agora = Date.now()) {
  if (agora - ultimoAvisoSemAssinatura < JANELA_AVISO_SEM_ASSINATURA_MS) return;
  ultimoAvisoSemAssinatura = agora;
  console.warn("[99Food webhook] evento aceito SEM assinatura (didi-header-sign ausente). Se esta linha se repete a cada janela de 10 min com trafego real, a 99 nao esta assinando os callbacks; se so aparece de vez em quando, e chamador anonimo.");
}

// So para teste: o aviso guarda estado no modulo e o teste precisa partir do zero.
export function reiniciarAvisoSemAssinatura() {
  ultimoAvisoSemAssinatura = 0;
}

// Texto vindo do corpo de um webhook PUBLICO nunca vai cru para log nem para a resposta: sem quebras
// de linha (injecao de linha de log), sem caracteres de controle e com tamanho limitado.
export function textoSeguro(valor: unknown, max = 60): string {
  return String(valor ?? "").replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").trim().slice(0, max);
}

// Handler principal — chamado direto do route handler.
// Contrato real DiDi:
//   - Nome do tipo em `type` (com fallback pra `event` da doc antiga)
//   - Payload do pedido em `data.order_info` (com fallback pra `data`)
//   - Assinatura no header `didi-header-sign` = MD5(rawBody + app_secret)
export async function handleWebhook(
  envelope: WebhookEnvelope,
  rawBody: string,
  headerSign: string | null
): Promise<WebhookResult> {
  const event = typeof envelope.type === "string"
    ? envelope.type
    : typeof envelope.event === "string" ? envelope.event : "unknown";

  await prisma.noventaNoveSyncLog.create({
    data: {
      syncType: `WEBHOOK:${event}`,
      startedAt: new Date(),
      finishedAt: new Date(),
      status: "RECEIVED",
      itemsProcessed: 0,
      errorMessage: null
    }
  });

  // Extrai pedido: real está em data.order_info, mas aceita data direto
  // como fallback pra webhooks de outros tipos.
  const orderInfo: OrderCallbackPayload | null = envelope.data?.order_info
    ?? (envelope.data as OrderCallbackPayload | undefined)
    ?? null;

  const store = await findStoreForCallback(envelope, orderInfo, rawBody);
  if (!store) {
    return {
      event,
      handled: false,
      reason: `Nenhuma loja NOVENTA_NOVE encontrada pra shop_id=${orderInfo?.shop?.shop_id ?? envelope.shop_id} / app_shop_id=${envelope.app_shop_id ?? orderInfo?.shop?.app_shop_id}. Evento ignorado.`,
      saleId: null
    };
  }

  const cred = await prisma.noventaNoveCredential.findFirst({ where: { active: true } });
  const exigeAssinatura = webhookExigeAssinatura(process.env);
  if (!cred && exigeAssinatura) {
    // Sem credencial não há como validar: com a política ligada, não aceita no escuro.
    console.warn("[99Food webhook] evento recusado: política exige assinatura e não há credencial ativa para validar");
    return { event, handled: false, reason: "Sem credencial para validar a assinatura", saleId: null };
  }
  if (cred) {
    const check = verifyWebhookSignature(headerSign, rawBody, cred.clientSecret);
    if (!check.valid) {
      // Log completo pra investigação, mas responde 200 pra 99 não reentregar
      // em loop se for erro de config nossa; retorna handled=false pra rastro.
      console.warn("[99Food webhook] assinatura rejeitada:", check.reason);
      return { event, handled: false, reason: `Assinatura inválida: ${check.reason}`, saleId: null };
    }
    if (!headerSign && exigeAssinatura) {
      console.warn("[99Food webhook] evento recusado: política exige assinatura e didi-header-sign está ausente");
      return { event, handled: false, reason: "Assinatura ausente", saleId: null };
    }
    if (headerSign && check.valid) {
      // Log só quando validou de fato (não quando aceitou sem sign)
      console.log("[99Food webhook] assinatura OK");
    }
    if (!headerSign) avisarSemAssinatura();
  }

  // orderNew / orderCreated / order_new / orderStatusChanged etc — todos
  // trazem OrderModel; persistimos como venda (upsert por order_id).
  const isOrderEvent = event.toLowerCase().startsWith("order") || event === "unknown";
  if (isOrderEvent) {
    if (!orderInfo) {
      return { event, handled: false, reason: "Payload sem order_info — nada a persistir", saleId: null };
    }
    try {
      const { saleId, confirmadaPelaApi } = await persistOrderCallback(store.id, orderInfo, rawBody);
      return {
        event,
        handled: Boolean(saleId),
        reason: !saleId
          ? "order_id ausente — nada persistido"
          : confirmadaPelaApi
            ? "Venda ja confirmada pela API financeira — o webhook nao altera"
            : "Pedido persistido/atualizado",
        saleId
      };
    } catch (error: unknown) {
      const message = safeErrorMessage(error, "Erro ao persistir pedido");
      return { event, handled: false, reason: message, saleId: null };
    }
  }

  return {
    event,
    handled: false,
    reason: `Evento "${event}" não tem handler específico ainda — logado e ignorado`,
    saleId: null
  };
}
