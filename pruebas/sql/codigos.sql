-- La corre correr-local.sh, con 04 aplicado. Se deshace al final.
\set ON_ERROR_STOP 1
begin;
insert into productos (id, nombre, precio, publicado, unidad_precio) values ('500', 'Producto de prueba', 1234.55, true, 'unidad');

set local prueba.ref = '00000000-0000-4000-8000-000000000500';

-- Como llama el sitio publicado hoy (sin p_codigo) y con la clave publica.
set local role anon;
select 'codigos: la llamada sin codigo sigue andando', (public.registrar_pedido(
  p_ref => gen_random_uuid(), p_cliente => '', p_nota => 'n', p_items => '[{"id":"500","cantidad":2}]') ->> 'total')::numeric = 2469.10 as ok;
select 'codigos: CYBERMARCIAL descuenta 10%', (r ->> 'total')::numeric = 2469.10 and (r ->> 'descuento_importe')::numeric = 246.91
    and (r ->> 'total_con_descuento')::numeric = 2222.19 as ok
  from public.registrar_pedido(current_setting('prueba.ref')::uuid, '', 'nota', '[{"id":"500","cantidad":2}]', ' cybermarcial ') r;
select 'codigos: reintentar no duplica ni cambia el descuento', (r ->> 'duplicado')::boolean and (r ->> 'total_con_descuento')::numeric = 2222.19 as ok
  from public.registrar_pedido(current_setting('prueba.ref')::uuid, '', 'nota', '[{"id":"500","cantidad":2}]', 'ARC1') r;
select 'codigos: ARC1 no descuenta', (r ->> 'total_con_descuento')::numeric = 1234.55 and r ->> 'referencia_promocional' = 'Referido por Angel' as ok
  from public.registrar_pedido(gen_random_uuid(), '', '', '[{"id":"500","cantidad":1}]', 'ARC1') r;
select 'codigos: uno desconocido entra sin descuento', (r ->> 'total_con_descuento')::numeric = 1234.55 and r ->> 'codigo' is null as ok
  from public.registrar_pedido(gen_random_uuid(), '', 'Modalidad: Retiro', '[{"id":"500","cantidad":1}]', 'ciber<marcial') r;
reset role;

select 'codigos: queda guardado', codigo_promocional = 'CYBERMARCIAL' and descuento_porcentaje = 10 and descuento_importe = 246.91
    and total_estimado = 2469.10 and total_con_descuento = 2222.19 as ok
  from pedidos_catalogo where ref = current_setting('prueba.ref')::uuid;
select 'codigos: el desconocido queda anotado', count(*) = 1 as ok
  from pedidos_catalogo where nota = E'Codigo a validar: CIBER<MARCIAL\nModalidad: Retiro' and codigo_promocional is null;
update codigos_pedido set activo = false where codigo = 'CYBERMARCIAL';
select 'codigos: uno apagado no descuenta', (r ->> 'descuento_importe')::numeric = 0 as ok
  from public.registrar_pedido(gen_random_uuid(), '', '', '[{"id":"500","cantidad":1}]', 'CYBERMARCIAL') r;
select 'codigos: una sola version de cada puerta', count(*) = 2 as ok
  from pg_proc where pronamespace = 'public'::regnamespace and proname in ('registrar_pedido', 'registrar_pedido_verificado');
-- Puerta de la proteccion contra robots, con la proteccion encendida y la directa cerrada.
revoke execute on function public.registrar_pedido(uuid, text, text, jsonb, text) from anon;
select 'codigos: con la puerta directa cerrada, anon no entra', not has_function_privilege('anon', 'public.registrar_pedido(uuid,text,text,jsonb,text)', 'execute') as ok;
update codigos_pedido set activo = true where codigo = 'CYBERMARCIAL';
set local role service_role;
select 'codigos: la puerta verificada descuenta', (r ->> 'total_con_descuento')::numeric = 1111.09 as ok
  from public.registrar_pedido_verificado(p_ip => '198.51.100.50', p_ref => gen_random_uuid(), p_cliente => '', p_nota => '', p_items => '[{"id":"500","cantidad":1}]', p_codigo => 'CYBERMARCIAL') r;
select 'codigos: la puerta verificada anda sin codigo', (r ->> 'total_con_descuento')::numeric = 1234.55 as ok
  from public.registrar_pedido_verificado(p_ip => '198.51.100.50', p_ref => gen_random_uuid(), p_cliente => '', p_nota => '', p_items => '[{"id":"500","cantidad":1}]') r;
reset role;
select 'codigos: permisos', not has_table_privilege('anon', 'codigos_pedido', 'select')
    and not has_function_privilege('anon', 'public.registrar_pedido_con_codigo(text,uuid,text,text,text,jsonb)', 'execute')
    and not has_function_privilege('anon', 'public.registrar_pedido_verificado(text,uuid,text,text,jsonb,text)', 'execute') as ok;
rollback;
