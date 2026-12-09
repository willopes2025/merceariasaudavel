import { Injectable, Logger } from '@nestjs/common';
import * as argon2 from 'argon2';
import { randomInt } from 'node:crypto';
import type { RecoverySettings } from '@mercearia/contracts';
import { PrismaService } from '../../common/prisma/prisma.service';
import { DomainError } from '../../common/errors/domain-error';
import { WhatsappSender } from '../notify/whatsapp.sender';
import { EmailService } from '../assistant/email.service';
import { AuditService } from '../../common/audit.service';
import type { RequestContext } from '../../common/tenancy/request-context';
import { AccessService } from './access.service';

const VALIDADE_MIN = 15;
const MAX_TENTATIVAS = 5;
/** Pedidos de código por login a cada 15 min (o resto é ignorado em silêncio). */
const MAX_PEDIDOS = 3;
const so = (s: string) => s.replace(/\D/g, '');
const mascaraFone = (f: string) => `(${f.slice(-11, -9) || '..'}) •••••-${f.slice(-4)}`;
const mascaraEmail = (e: string) => e.replace(/^(.)[^@]*(@.*)$/, '$1•••$2');

/**
 * Esqueci a senha. A pessoa digita o e-mail (usuário) ou o CPF (funcionário com acesso); o código de 6 números vai
 * para o WhatsApp e/ou o e-mail de recuperação da EMPRESA (Configurações › Recuperação de senha), não para a pessoa:
 * assim quem cuida da loja sabe de cada troca de senha. A resposta é a mesma exista o cadastro ou não.
 */
@Injectable()
export class RecoveryService {
  private readonly log = new Logger('Recuperar senha');
  private readonly pedidos = new Map<string, number[]>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly sender: WhatsappSender,
    private readonly email: EmailService,
    private readonly audit: AuditService,
    private readonly access: AccessService,
  ) {}

  // ───────────── Configuração ─────────────

  async config(ctx: RequestContext) {
    const s = await this.prisma.tenantSetting.findUnique({ where: { tenantId: ctx.tenantId }, select: { recoveryPhone: true, recoveryEmail: true } });
    return {
      recoveryPhone: s?.recoveryPhone ?? null,
      recoveryEmail: s?.recoveryEmail ?? null,
      whatsappLigado: this.sender.enabled,
      emailLigado: this.email.ligado,
    };
  }

  async salvar(ctx: RequestContext, d: RecoverySettings) {
    await this.prisma.tenantSetting.upsert({ where: { tenantId: ctx.tenantId }, create: { tenantId: ctx.tenantId, ...d }, update: d });
    await this.audit.record(ctx, 'settings.recovery', 'tenant_setting', ctx.tenantId, { telefone: !!d.recoveryPhone, email: !!d.recoveryEmail });
    return this.config(ctx);
  }

  /** Manda um código de teste para conferir se chega. */
  async testar(ctx: RequestContext) {
    const s = await this.config(ctx);
    const enviados = await this.enviar(s.recoveryPhone, s.recoveryEmail, 'Teste do sistema da Mercearia: é para este WhatsApp/e-mail que vão os códigos de "esqueci a senha". Nenhuma ação é necessária.', 'Teste da recuperação de senha');
    if (!enviados.length) throw new DomainError('RECOVERY_NOT_SENT', this.semCanal(s), undefined, 400);
    return { enviados };
  }

  private semCanal(s: { recoveryPhone: string | null; recoveryEmail: string | null; whatsappLigado: boolean; emailLigado: boolean }) {
    if (!s.recoveryPhone && !s.recoveryEmail) return 'Cadastre o WhatsApp ou o e-mail de recuperação em Configurações › Recuperação de senha.';
    const faltas = [s.recoveryPhone && !s.whatsappLigado ? 'o WhatsApp da loja está desconectado (Funil › Configurar)' : '', s.recoveryEmail && !s.emailLigado ? 'o e-mail de envio não está configurado (Configurações › Integrações)' : ''].filter(Boolean);
    return `Não consegui enviar: ${faltas.join(' e ') || 'o envio falhou'}.`;
  }

  /** Envia pelo que estiver disponível; devolve por onde foi (mascarado). */
  private async enviar(fone: string | null, email: string | null, texto: string, assunto: string) {
    const enviados: string[] = [];
    if (fone && this.sender.enabled) {
      const r = await this.sender.sendText(fone, texto).catch((e) => ({ ok: false, reason: (e as Error).message }));
      if (r.ok) enviados.push(`WhatsApp ${mascaraFone(fone)}`);
      else this.log.warn(`WhatsApp: ${'reason' in r ? r.reason : 'falhou'}`);
    }
    if (email && this.email.ligado) {
      try {
        const r = await this.email.enviar(email, assunto, texto);
        if (!r.simulado) enviados.push(`e-mail ${mascaraEmail(email)}`);
      } catch (e) {
        this.log.warn(`E-mail: ${(e as Error).message}`);
      }
    }
    return enviados;
  }

  // ───────────── Esqueci a senha ─────────────

  /** Usuários ativos com este e-mail, ou ligados ao funcionário com este CPF. */
  private async quem(login: string) {
    const l = login.trim();
    if (l.includes('@')) {
      return this.prisma.appUser.findMany({ where: { email: { equals: l, mode: 'insensitive' }, status: 'active', tenant: { status: 'active' } }, select: { id: true, tenantId: true, name: true, email: true } });
    }
    const cpf = so(l);
    if (cpf.length !== 11) return [];
    const funcs = await this.prisma.employee.findMany({ where: { userId: { not: null } }, select: { userId: true, cpf: true } });
    const ids = funcs.filter((f) => f.cpf && so(f.cpf) === cpf).map((f) => f.userId!);
    if (!ids.length) return [];
    return this.prisma.appUser.findMany({ where: { id: { in: ids }, status: 'active', tenant: { status: 'active' } }, select: { id: true, tenantId: true, name: true, email: true } });
  }

  private limite(login: string) {
    const k = login.trim().toLowerCase();
    const agora = Date.now();
    const lista = (this.pedidos.get(k) ?? []).filter((t) => agora - t < 15 * 60_000);
    if (lista.length >= MAX_PEDIDOS) return false;
    lista.push(agora);
    this.pedidos.set(k, lista);
    return true;
  }

  async pedir(login: string) {
    const generica = { ok: true, mensagem: 'Se o e-mail ou CPF estiver cadastrado, enviamos um código de 6 números para o WhatsApp e/ou o e-mail de recuperação da empresa. Peça o código para quem cuida da loja.' };
    if (!this.limite(login)) throw new DomainError('RECOVERY_LIMIT', 'Muitos pedidos de código. Espere 15 minutos e tente de novo.', undefined, 429);
    const usuarios = await this.quem(login);
    for (const u of usuarios) {
      const s = await this.prisma.tenantSetting.findUnique({ where: { tenantId: u.tenantId }, select: { recoveryPhone: true, recoveryEmail: true } });
      const fone = s?.recoveryPhone ?? null;
      const email = s?.recoveryEmail ?? null;
      const codigo = String(randomInt(0, 1_000_000)).padStart(6, '0');
      const texto = `🔐 Código para ${u.name.split(' ')[0]} trocar a senha do sistema da Mercearia: ${codigo}\n\nVale por ${VALIDADE_MIN} minutos. Se ninguém da equipe pediu, ignore esta mensagem.`;
      const enviados = await this.enviar(fone, email, texto, `Código para trocar a senha: ${codigo}`);
      if (!enviados.length) {
        // Aqui dá para ser direto: sem canal ninguém recebe, e a mensagem não revela se a pessoa existe em outra empresa.
        throw new DomainError('RECOVERY_NOT_SENT', `${this.semCanal({ recoveryPhone: fone, recoveryEmail: email, whatsappLigado: this.sender.enabled, emailLigado: this.email.ligado })} Fale com a Wide pelo WhatsApp para liberar o acesso.`, undefined, 503);
      }
      await this.prisma.passwordReset.updateMany({ where: { userId: u.id, usedAt: null }, data: { usedAt: new Date() } });
      await this.prisma.passwordReset.create({ data: { tenantId: u.tenantId, userId: u.id, codeHash: await argon2.hash(codigo), expiresAt: new Date(Date.now() + VALIDADE_MIN * 60_000) } });
      await this.audit.record({ tenantId: u.tenantId, userId: u.id, storeIds: [], permissions: [] }, 'user.password_reset_requested', 'app_user', u.id, { enviados });
      return { ...generica, mensagem: `Enviamos um código de 6 números para ${enviados.join(' e ')}. Peça o código para quem cuida da loja.` };
    }
    return generica;
  }

  /** Confere o código e grava a nova senha. Devolve o e-mail para o login automático. */
  async trocar(login: string, codigo: string, novaSenha: string) {
    const invalido = () => new DomainError('RECOVERY_INVALID', 'Código errado ou vencido. Peça um novo código.', undefined, 400);
    const usuarios = await this.quem(login);
    for (const u of usuarios) {
      const r = await this.prisma.passwordReset.findFirst({ where: { userId: u.id, usedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' } });
      if (!r) continue;
      if (r.attempts >= MAX_TENTATIVAS) {
        await this.prisma.passwordReset.update({ where: { id: r.id }, data: { usedAt: new Date() } });
        throw new DomainError('RECOVERY_LOCKED', 'Muitas tentativas erradas. Peça um novo código.', undefined, 429);
      }
      if (!(await argon2.verify(r.codeHash, codigo))) {
        await this.prisma.passwordReset.update({ where: { id: r.id }, data: { attempts: { increment: 1 } } });
        throw invalido();
      }
      await this.prisma.$transaction([
        this.prisma.passwordReset.update({ where: { id: r.id }, data: { usedAt: new Date() } }),
        this.prisma.appUser.update({ where: { id: u.id }, data: { passwordHash: await argon2.hash(novaSenha), mustChangePassword: false, passwordChangedAt: new Date() } }),
      ]);
      this.access.forget(u.id, u.tenantId);
      await this.audit.record({ tenantId: u.tenantId, userId: u.id, storeIds: [], permissions: [] }, 'user.password_reset', 'app_user', u.id, {});
      return { email: u.email };
    }
    throw invalido();
  }
}
