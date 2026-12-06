#!/usr/bin/env bash
# Sobe o servidor de WhatsApp por QR Code (Evolution API) da Mercearia, na mesma VPS:
#   - cria a chave EVOLUTION_API_KEY no .env, se ainda não existir (ninguém precisa digitar);
#   - cria a base "evolution" no Postgres da Mercearia, se ainda não existir;
#   - liga o contêiner mercearia-whatsapp.
# Pode rodar quantas vezes quiser: só faz o que falta.
set -euo pipefail
cd "$(dirname "$0")/.."
COMPOSE="docker compose -f docker-compose.prod.yml"

touch .env
if ! grep -q '^EVOLUTION_API_KEY=.\+' .env; then
  sed -i '/^EVOLUTION_API_KEY=/d' .env
  echo "EVOLUTION_API_KEY=$(openssl rand -hex 32)" >> .env
  echo "   chave do servidor de WhatsApp criada no .env"
fi

$COMPOSE up -d mercearia-db >/dev/null
for i in $(seq 1 30); do
  $COMPOSE exec -T mercearia-db pg_isready -q && break
  sleep 2
done
U=$(grep -E '^POSTGRES_USER=' .env | cut -d= -f2- || true); U=${U:-mercearia}
D=$(grep -E '^POSTGRES_DB=' .env | cut -d= -f2- || true); D=${D:-mercearia}
if ! $COMPOSE exec -T mercearia-db psql -U "$U" -d "$D" -tAc "SELECT 1 FROM pg_database WHERE datname='evolution'" | grep -q 1; then
  $COMPOSE exec -T mercearia-db psql -U "$U" -d "$D" -c "CREATE DATABASE evolution" >/dev/null
  echo "   base 'evolution' criada"
fi

$COMPOSE up -d mercearia-whatsapp
echo "   servidor de WhatsApp no ar (só na rede interna)"
