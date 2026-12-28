#!/usr/bin/env bash
# Crea un Postgres temporal, aplica supabase/*.sql con los stubs y corre
# los casos de esta carpeta.
# Requiere los binarios de PostgreSQL (initdb, pg_ctl, psql). No usa red.
set -euo pipefail
RAIZ="$(cd "$(dirname "$0")/../.." && pwd)"
BIN="${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
DIR="$(mktemp -d)"
COMO=""
if [ "$(id -u)" = "0" ]; then chown postgres "$DIR"; COMO="su postgres -c"; fi
correr() { if [ -n "$COMO" ]; then $COMO "$*"; else bash -c "$*"; fi; }
# -U postgres: sin esto, corriendo como otro usuario (el runner de CI) el
# superusuario se llamaria como ese usuario y psql -U postgres no entraria.
correr "$BIN/initdb -D $DIR/data -A trust -U postgres >/dev/null"
correr "$BIN/pg_ctl -D $DIR/data -o '-k $DIR -c listen_addresses=' -l $DIR/log -w start >/dev/null"
trap 'correr "$BIN/pg_ctl -D $DIR/data -m fast stop >/dev/null"; rm -rf "$DIR"' EXIT
PSQL="psql -h $DIR -U postgres -v ON_ERROR_STOP=1 -q -X"
$PSQL -f "$RAIZ/pruebas/sql/stubs-local.sql"
$PSQL -f "$RAIZ/supabase/01-catalogo.sql" >/dev/null 2>&1
sed '/create extension/d' "$RAIZ/supabase/02-sincronizacion.sql" | $PSQL >/dev/null 2>&1
$PSQL -f "$RAIZ/supabase/03-pedidos.sql" >/dev/null 2>&1
$PSQL -f "$RAIZ/supabase/05-feteado.sql" >/dev/null 2>&1
$PSQL -At -F ' | ' -f "$RAIZ/pruebas/sql/casos.sql"
$PSQL -At -F ' | ' -f "$RAIZ/pruebas/sql/feteado.sql"
# Con los codigos de descuento aplicados (04): el 10% va sobre el total ya feteado.
$PSQL -f "$RAIZ/supabase/04-codigos-pedido.sql" >/dev/null 2>&1
# Se corre dos veces: tiene que ser re-ejecutable.
$PSQL -f "$RAIZ/supabase/04-codigos-pedido.sql" >/dev/null 2>&1
$PSQL -At -F ' | ' -f "$RAIZ/pruebas/sql/feteado-con-codigo.sql"
$PSQL -At -F ' | ' -f "$RAIZ/pruebas/sql/codigos.sql"
$PSQL -f "$RAIZ/supabase/04-vuelta-atras.sql" >/dev/null 2>&1
$PSQL -At -F ' | ' -f "$RAIZ/pruebas/sql/codigos-vuelta-atras.sql"
# Vuelta atras: con 03 de nuevo, un pedido con "feteado" entra sin recargo.
$PSQL -f "$RAIZ/supabase/03-pedidos.sql" >/dev/null 2>&1
$PSQL -At -F ' | ' -f "$RAIZ/pruebas/sql/feteado-vuelta-atras.sql"
