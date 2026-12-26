-- ===================================================================
--  SERVICIO DE FETEADO EN LOS PEDIDOS DEL CATALOGO
--
--  Correr despues de 03-pedidos.sql (con o sin 04-codigos-pedido.sql) y
--  ANTES de publicar el app.js que manda "feteado" en cada producto.
--  Va todo junto o no va nada (transaccion). Es seguro correrlo mas de una
--  vez, no borra ni modifica pedidos ya guardados.
--
--  El navegador manda solo feteado = true/false. Que productos lo admiten y
--  cuanto se recarga lo decide la base; el precio guardado ya lo incluye.
--
--  Mientras se aplica, el sitio publicado sigue tomando pedidos: si no manda
--  "feteado", el pedido se guarda igual que antes.
--
--  Volver atras: publicar de nuevo el app.js anterior y correr otra vez
--  03-pedidos.sql (y 04-codigos-pedido.sql si estaba aplicado). Las dos
--  columnas pueden quedar: no molestan y conservan lo ya guardado. Por lo
--  mismo, si se vuelve a correr 03 por otro motivo, correr despues este.
-- ===================================================================

begin;

alter table pedidos_catalogo_items add column if not exists feteado boolean not null default false;
alter table pedidos_catalogo_items add column if not exists recargo_porcentaje numeric(5,2) not null default 0;

-- Misma regla que FETEADO en docs/config.js: si cambia una, cambia la otra.
create or replace function public._admite_feteado(p_nombre text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select n like '%panceta%' and n not like '%chips%' and n not like '%fetas%'
  from (select lower(translate(coalesce(p_nombre, ''), 'ÁÉÍÓÚáéíóú', 'AEIOUaeiou')) as n) t;
$$;
revoke all on function public._admite_feteado(text) from public, anon, authenticated;

-- La misma funcion de 03-pedidos.sql, mas el feteado.
create or replace function public._registrar_pedido(p_ip text, p_ref uuid, p_cliente text, p_nota text, p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  -- Limites. Ajustar aca si el negocio crece.
  c_max_por_ip_10min constant int := 5;
  c_max_por_ip_dia   constant int := 30;
  c_max_global_hora  constant int := 150;
  -- Recargo del feteado. Tiene que ser el mismo que FETEADO en docs/config.js:
  -- el sitio lo usa para mostrar el total, pero el que vale es este.
  c_recargo_feteado  constant numeric(5,2) := 15;

  v_ip       text := coalesce(nullif(btrim(p_ip), ''), 'desconocida');
  v_id       uuid;
  v_total    numeric(14,2);
  v_moneda   text;
  v_malos    text;
  v_lineas   jsonb;
  v_existe   pedidos_catalogo%rowtype;
begin
  -- ── Formato ──────────────────────────────────────────────────────
  if p_ref is null then
    raise exception using errcode = 'P0001', hint = 'formato',
      message = 'Falta la referencia del pedido.';
  end if;
  if p_items is null or jsonb_typeof(p_items) is distinct from 'array' then
    raise exception using errcode = 'P0001', hint = 'formato',
      message = 'El pedido no tiene el formato esperado.';
  end if;
  if jsonb_array_length(p_items) not between 1 and 100 then
    raise exception using errcode = 'P0001', hint = 'limite_lineas',
      message = 'El pedido tiene que tener entre 1 y 100 productos.';
  end if;

  -- ── Idempotencia ─────────────────────────────────────────────────
  -- El lock por ref serializa dos envios simultaneos del mismo pedido.
  perform pg_advisory_xact_lock(hashtextextended('pedido:' || p_ref::text, 0));
  select * into v_existe from pedidos_catalogo where ref = p_ref;
  if found then
    return jsonb_build_object(
      'id', v_existe.id, 'ref', v_existe.ref, 'total', v_existe.total_estimado,
      'moneda', v_existe.moneda, 'duplicado', true,
      'lineas', coalesce((select jsonb_agg(jsonb_build_object(
                  'id', i.producto_id, 'cantidad', i.cantidad, 'precio', i.precio, 'feteado', i.feteado) order by i.id)
                from pedidos_catalogo_items i where i.pedido_id = v_existe.id), '[]'::jsonb));
  end if;

  -- ── Validacion de cada linea (antes de escribir nada) ────────────
  if exists (
    select 1 from jsonb_array_elements(p_items) e
    where jsonb_typeof(e) is distinct from 'object'
       or jsonb_typeof(e->'id') is distinct from 'string'
       or length(e->>'id') not between 1 and 64
       or jsonb_typeof(e->'cantidad') is distinct from 'number'
       or (e->>'cantidad') !~ '^[0-9]{1,3}$'
       or (e->>'cantidad')::int < 1
  ) then
    raise exception using errcode = 'P0001', hint = 'cantidad_invalida',
      message = 'Hay productos con cantidades invalidas (tienen que ser enteros de 1 a 999).';
  end if;

  -- "feteado" es opcional (las paginas viejas no lo mandan), pero si viene
  -- tiene que ser true o false.
  if exists (
    select 1 from jsonb_array_elements(p_items) e
    where e ? 'feteado' and jsonb_typeof(e->'feteado') is distinct from 'boolean'
  ) then
    raise exception using errcode = 'P0001', hint = 'formato',
      message = 'El pedido no tiene el formato esperado.';
  end if;

  if (select count(*) from jsonb_array_elements(p_items))
     <> (select count(distinct e->>'id') from jsonb_array_elements(p_items) e) then
    raise exception using errcode = 'P0001', hint = 'ids_repetidos',
      message = 'El pedido trae el mismo producto mas de una vez.';
  end if;

  if lower(coalesce((select valor from config where clave = 'pedidos_activos'), 'si')) = 'no' then
    raise exception using errcode = 'P0001', hint = 'pedidos_cerrados',
      message = 'Por ahora no estamos tomando pedidos desde el catalogo.';
  end if;

  select string_agg(e->>'id', ',')
    into v_malos
  from jsonb_array_elements(p_items) e
  left join productos pr on pr.id = e->>'id' and pr.publicado and not pr.sin_stock
  where pr.id is null;
  if v_malos is not null then
    raise exception using errcode = 'P0001', hint = 'productos_no_disponibles', detail = v_malos,
      message = 'Algunos productos ya no estan disponibles.';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_items) e
    join productos pr on pr.id = e->>'id'
    where (e->>'feteado')::boolean and not public._admite_feteado(pr.nombre)
  ) then
    raise exception using errcode = 'P0001', hint = 'feteado_no_disponible',
      message = 'Uno de los productos no tiene servicio de feteado.';
  end if;

  if (select count(distinct pr.moneda) from jsonb_array_elements(p_items) e
      join productos pr on pr.id = e->>'id') > 1 then
    raise exception using errcode = 'P0001', hint = 'monedas_mezcladas',
      message = 'El pedido mezcla productos con monedas distintas.';
  end if;

  -- ── Limite de frecuencia ─────────────────────────────────────────
  -- Sin IP identificable no se aplica el limite por IP: si no, todos los
  -- clientes compartirian el mismo cupo de 5 pedidos. Queda el global.
  perform pg_advisory_xact_lock(hashtextextended('ip:' || v_ip, 0));
  if (v_ip <> 'desconocida' and (
        (select count(*) from pedidos_catalogo where origen_ip = v_ip and creado_en > now() - interval '10 minutes') >= c_max_por_ip_10min
     or (select count(*) from pedidos_catalogo where origen_ip = v_ip and creado_en > now() - interval '1 day') >= c_max_por_ip_dia))
     or (select count(*) from pedidos_catalogo where creado_en > now() - interval '1 hour') >= c_max_global_hora then
    -- PT429: PostgREST responde HTTP 429.
    raise exception using errcode = 'PT429', hint = 'demasiados_pedidos',
      message = 'Recibimos muchos pedidos seguidos. Proba de nuevo en unos minutos.';
  end if;

  -- ── Escritura ────────────────────────────────────────────────────
  select max(pr.moneda) into v_moneda
  from jsonb_array_elements(p_items) e join productos pr on pr.id = e->>'id';

  insert into pedidos_catalogo (ref, cliente, nota, moneda, origen_ip)
  values (p_ref,
          left(btrim(coalesce(p_cliente, '')), 300),
          left(btrim(coalesce(p_nota, '')), 300),
          coalesce(v_moneda, 'ARS'),
          left(v_ip, 64))
  returning id into v_id;

  -- Precio de la linea: por caja cerrada se redondea a centavos ANTES de
  -- multiplicar por la cantidad; el recargo del feteado se suma despues y se
  -- vuelve a redondear (igual que el navegador).
  insert into pedidos_catalogo_items (pedido_id, producto_id, nombre, precio, cantidad, feteado, recargo_porcentaje)
  select v_id, l.id, l.nombre,
         case when l.feteado then round(l.base * (100 + c_recargo_feteado) / 100, 2) else l.base end,
         l.cantidad, l.feteado,
         case when l.feteado then c_recargo_feteado else 0 end
  from (
    select t.n, pr.id, pr.nombre,
           (e->>'cantidad')::int as cantidad,
           coalesce((e->>'feteado')::boolean, false) as feteado,
           case when pr.precio is null then null
                when pr.solo_caja and pr.unidad_precio = 'unidad' and pr.unidades_caja > 1
                  then round(pr.precio * pr.unidades_caja, 2)
                when pr.solo_caja and pr.unidad_precio = 'kg' and pr.kg_caja > 0
                  then round(pr.precio * pr.kg_caja, 2)
                else pr.precio end as base
    from jsonb_array_elements(p_items) with ordinality as t(e, n)
    join productos pr on pr.id = e->>'id'
  ) l
  order by l.n;

  select coalesce(sum(coalesce(i.precio, 0) * i.cantidad), 0),
         coalesce(jsonb_agg(jsonb_build_object('id', i.producto_id, 'cantidad', i.cantidad, 'precio', i.precio, 'feteado', i.feteado) order by i.id), '[]'::jsonb)
    into v_total, v_lineas
  from pedidos_catalogo_items i where i.pedido_id = v_id;

  update pedidos_catalogo set total_estimado = v_total where id = v_id;

  return jsonb_build_object('id', v_id, 'ref', p_ref, 'total', v_total, 'moneda', coalesce(v_moneda, 'ARS'),
                            'duplicado', false, 'lineas', v_lineas);
end;
$$;

revoke all on function public._registrar_pedido(text, uuid, text, text, jsonb) from public, anon, authenticated;

commit;

-- Para ver los pedidos feteados (SQL Editor):
--   select upper(left(p.ref::text, 8)) as ref, p.creado_en, i.nombre, i.cantidad, i.precio, i.recargo_porcentaje
--   from pedidos_catalogo_items i join pedidos_catalogo p on p.id = i.pedido_id
--   where i.feteado order by p.creado_en desc limit 20;
