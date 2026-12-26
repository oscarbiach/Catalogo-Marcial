# Conectar el catálogo con Supabase

## Estado (07/10/2026)

- Proyecto de Supabase: **Catalago Marcial** (`tdyekqddpchjjiuhglhv`), separado de la app de pedidos.
- Esquema aplicado, con seguridad por filas, y probado con la clave pública.
- **Sincronización automática activa:** cada 10 minutos Supabase lee el catálogo de tu Apps Script (`?action=catalog`) y lo copia a las tablas. Es lo mismo que hace hoy la tarea programada de Insforge, así que **no hay que tocar el Apps Script**. Detalle en `02-sincronizacion.sql`.
- Primera sincronización: 322 productos (269 publicados, 53 ocultos) y 17 datos de configuración.
- `docs/config.js` apunta a este proyecto con `activo: true`. Insforge ya no se usa.

Para mirar cómo viene la sincronización (en el SQL Editor de Supabase):

```sql
select * from sincronizacion_log order by id desc limit 10;
```

## Dominio

El sitio se publica en **https://distribuidoramarcial.com** (GitHub Pages, archivo `docs/CNAME`). La dirección vieja `oscarbiach.github.io/Catalogo-Marcial/` redirige sola. DNS en Namecheap (BasicDNS): 4 registros A a las IPs de GitHub Pages y CNAME `www` → `oscarbiach.github.io.`.

## Pasos

1. **Crear el proyecto.** En supabase.com, un proyecto nuevo solo para el catálogo (no el de la app de pedidos). Anotá la contraseña de la base en un lugar seguro.
2. **Crear las tablas.** Abrí *SQL Editor → New query*, pegá todo `01-catalogo.sql` y tocá *Run*. (El orden es 01 → 02 → 03.) Al final tiene que mostrar 4 tablas con `seguridad_activada = true`.
3. **Copiar la URL y la clave pública.** En *Project Settings → API*: la *Project URL* y la clave **anon / publishable**. Estas dos sí se pueden pegar en el sitio.
4. **Encender el sitio.** En `docs/config.js`, bloque `SUPABASE`: pegá `URL` y `ANON` y poné `activo: true`.
5. **Cargar los datos.** Correr `02-sincronizacion.sql` en el SQL Editor. Programa la copia automática desde tu Apps Script y no hay que pegar nada en él. Se puede volver a correr sin romper nada.
6. **Registro de pedidos.** Correr `03-pedidos.sql`. Crea `registrar_pedido` con límite por IP, idempotencia y validación estricta, y borra la versión vieja sin límites. Correrlo **antes** de publicar el `app.js` nuevo.
7. **Códigos de pedido.** Correr `04-codigos-pedido.sql`. Activa `ARC1` como referencia de Ángel y `CYBERMARCIAL` con 10% de descuento; los códigos se validan en la base y cada pedido guarda el descuento y `total_con_descuento`. Un código desconocido no frena el pedido: queda anotado en la nota. **Después** de correrlo, poner `CODIGOS_SERVIDOR_ACTIVOS: true` en `docs/config.js`; al revés no, porque los pedidos dejarían de registrarse. Si se vuelve a correr 03, correr 04 otra vez. Para volver atrás: `04-vuelta-atras.sql`.
8. **Feteado.** Correr `05-feteado.sql`. Guarda qué productos van feteados y suma el 15% en la base. Correrlo **antes** de publicar el `app.js` que manda ese dato. La regla y el recargo tienen que ser los mismos que `FETEADO` en `docs/config.js`.
9. **Probar.** Abrí el sitio con la consola del navegador abierta. No debería haber avisos de "Supabase no respondió". Mandá un pedido de prueba y mirá que aparezca en *Table Editor → pedidos_catalogo*.

## Qué puede y qué no puede hacer el sitio

| | Con la clave pública (la del sitio) |
|---|---|
| Leer productos publicados | Sí |
| Leer los textos de `config` | Sí (todo lo que esté ahí es público) |
| Leer o editar pedidos | **No** |
| Cambiar productos o precios | **No** |
| Registrar un pedido | Solo con `registrar_pedido`, que usa los precios de la base, no los del navegador |

## Cosas a tener en cuenta

- **Clave `service_role`:** es secreta, da acceso total. Solo va en las propiedades del script de Apps Script. Nunca en el repositorio, en `config.js` ni en un chat.
- **Pedidos de relleno:** cualquiera que conozca la clave pública puede llamar a `registrar_pedido`. Desde `03-pedidos.sql` la función limita a 5 pedidos cada 10 minutos y 30 por día por IP, y 150 por hora en total. Es una mitigación: el arreglo de fondo (Edge Function con Cloudflare Turnstile) ya está desplegado y se enciende con las claves; ver `LEEME-TURNSTILE.md`.
- **Salud de la sincronización:** `select * from estado_sincronizacion;` muestra la última corrida buena y cuántas fallaron seguidas. Si `antiguedad` pasa de 1 hora, la sincronización está caída; el sitio avisa a los clientes pasadas 2 horas.
- **Pruebas:** `pruebas/sql/correr-local.sh` aplica los archivos en un Postgres temporal y corre `pruebas/sql/casos.sql` y `pruebas/sql/feteado.sql`. Nunca correr los casos en producción.
- **Orden por "más vendidos":** se calcula automáticamente con las cantidades de los pedidos enviados desde el catálogo y se actualiza al instante al registrar cada pedido. Por defecto usa los últimos 90 días; para cambiar la ventana, crear o editar en `config` la clave `ranking_ventas_dias` con un número entre 1 y 3650. La planilla queda como desempate para productos sin ventas. Las ventas recibidas por otros canales no entran al ranking hasta que también se registren en Supabase.
- **Productos que salen de la planilla:** quedan con `publicado = false`. No se borran, así que la historia de pedidos se conserva.
- **Volver atrás:** poner `activo: false` en el bloque `SUPABASE` de `config.js`. El sitio vuelve a leer del Apps Script.
