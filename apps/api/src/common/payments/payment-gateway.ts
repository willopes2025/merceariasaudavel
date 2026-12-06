import { Injectable, Logger } from '@nestjs/common';
import { cfg, onIntegrationsChange } from '../config/integrations';
import { MercadoPagoProvider } from './mercadopago';
import type { PaymentProvider } from './provider';
import { TestProvider } from './test-provider';

/**
 * Escolhe o provedor pela tela Configurações → Integrações (ou pelo .env do servidor):
 * MP_ACCESS_TOKEN → Mercado Pago; PAY_PROVIDER=teste → provedor de teste;
 * nada → pagamento online desligado.
 */
@Injectable()
export class PaymentGateway {
  private readonly logger = new Logger('Pagamento online');
  provider: PaymentProvider | null = null;
  private assinatura = '';

  constructor() {
    this.montar();
    onIntegrationsChange(() => this.montar());
  }

  /** Refaz o provedor quando a chave muda (sem reiniciar o servidor). */
  private montar() {
    const kind = (cfg('PAY_PROVIDER') ?? '').toLowerCase();
    const token = cfg('MP_ACCESS_TOKEN');
    const segredo = cfg('MP_WEBHOOK_SECRET') ?? null;
    const assinatura = `${kind}|${token ?? ''}|${segredo ?? ''}`;
    if (assinatura === this.assinatura) return;
    this.assinatura = assinatura;
    if (kind === 'teste') this.provider = new TestProvider();
    else if (token) this.provider = new MercadoPagoProvider(token, segredo);
    else this.provider = null;
    this.logger.log(this.provider ? `Provedor: ${this.provider.name}${this.provider.testMode ? ' (teste)' : ''}` : 'Pagamento online desligado');
  }

  /** Endereço público do sistema (avisos do provedor e volta do checkout). */
  publicUrl(): string | null {
    const url = process.env.PUBLIC_URL?.trim().replace(/\/+$/, '');
    return url && /^https?:\/\//.test(url) ? url : null;
  }

  webhookUrl(): string | null {
    const base = this.publicUrl();
    return base && this.provider?.name === 'mercadopago' ? `${base}/v1/payments/webhook/mercadopago` : null;
  }
}
