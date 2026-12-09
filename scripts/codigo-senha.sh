#!/usr/bin/env bash
# Suporte da Wide: gera um código de "esqueci a senha" para um usuário e mostra AQUI no terminal.
# Use quando a loja não consegue receber o código (WhatsApp desconectado e sem e-mail de recuperação).
# Uso:  ./scripts/codigo-senha.sh nome@email.com
# Depois: na tela de login, "Esqueci a senha" → digite o mesmo e-mail → "Enviar código" pode falhar; clique
# direto em "Já tenho um código" e use este código (vale 15 minutos).
set -euo pipefail
EMAIL="${1:?Uso: ./scripts/codigo-senha.sh nome@email.com}"
cd "$(dirname "$0")/.." && docker compose -f docker-compose.prod.yml exec -T -e ALVO="$EMAIL" mercearia-app node -e '
const { PrismaClient } = require("@prisma/client");
const { PrismaPg } = require("@prisma/adapter-pg");
const argon2 = require("argon2");
const { randomInt } = require("node:crypto");
(async () => {
  const p = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL, max: 2 }) });
  const us = await p.appUser.findMany({ where: { email: { equals: process.env.ALVO.trim(), mode: "insensitive" }, status: "active" }, select: { id: true, tenantId: true, name: true } });
  if (!us.length) { console.log("Nenhum usuário ativo com esse e-mail."); process.exit(1); }
  for (const u of us) {
    const codigo = String(randomInt(0, 1000000)).padStart(6, "0");
    await p.passwordReset.updateMany({ where: { userId: u.id, usedAt: null }, data: { usedAt: new Date() } });
    await p.passwordReset.create({ data: { tenantId: u.tenantId, userId: u.id, codeHash: await argon2.hash(codigo), expiresAt: new Date(Date.now() + 15 * 60000) } });
    console.log(`Código para ${u.name}: ${codigo}  (vale 15 minutos)`);
  }
  await p.$disconnect();
})().catch((e) => { console.error(e.message); process.exit(1); });
'
