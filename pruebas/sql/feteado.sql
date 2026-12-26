-- Servicio de feteado (supabase/05-feteado.sql). Mismas reglas que casos.sql:
-- corre en una transaccion que se deshace y NO es para produccion.
\set ON_ERROR_STOP 1
begin;

create function pg_temp.debe_fallar(sql text, patron text) returns text language plpgsql as $$
begin
  execute sql;
  raise exception 'Se esperaba un error que contenga "%"', patron;
exception when others then
  if sqlerrm not like '%' || patron || '%' then raise; end if;
  return 'ok';
end $$;

insert into caja_cerrada_kg values ('404', 3.5) on conflict do nothing;
insert into productos (id, nombre, precio, publicado, unidad_precio, solo_caja, kg_caja) values
  ('400', 'Panceta ahumada - Bosio', 23415, true, 'kg', false, 0),
  ('401', 'PANCETA Ahumada - Klein', 14287, true, 'kg', false, 0),
  ('402', 'Panceta ahumada en fetas al vacio', 28155, true, 'kg', false, 0),
  ('403', 'Panceta centavos', 1.90, true, 'kg', false, 0),
  ('404', 'Panceta por caja', 1000.10, true, 'kg', true, 3.5),
  ('405', 'Panceta sin precio', null, true, 'kg', false, 0),
  ('300', 'Mayonesa', 500, true, 'unidad', false, 0);

select 'feteado: total igual al de WhatsApp', (public.registrar_pedido('22222222-2222-4222-8222-222222222222', '', '',
  '[{"id":"400","cantidad":1,"feteado":true},{"id":"401","cantidad":1,"feteado":true},{"id":"300","cantidad":2}]') ->> 'total')::numeric = 44357.30 as ok;
select 'feteado: queda guardado con su recargo', (select bool_and(i.feteado = (i.producto_id <> '300')
    and i.recargo_porcentaje = case when i.producto_id = '300' then 0 else 15 end) and count(*) = 3
  from pedidos_catalogo_items i join pedidos_catalogo p on p.id = i.pedido_id where p.ref = '22222222-2222-4222-8222-222222222222') as ok;
select 'feteado: reintento devuelve lo guardado', (r ->> 'duplicado')::boolean and (r ->> 'total')::numeric = 44357.30
    and (r -> 'lineas' -> 0 ->> 'feteado')::boolean as ok
  from public.registrar_pedido('22222222-2222-4222-8222-222222222222', '', '', '[{"id":"400","cantidad":1}]') r;
select 'sin el dato (pagina vieja): igual que antes', (public.registrar_pedido(gen_random_uuid(), '', '',
  '[{"id":"400","cantidad":2}]') ->> 'total')::numeric = 46830 as ok;
select 'feteado false: sin recargo', (public.registrar_pedido(gen_random_uuid(), '', '',
  '[{"id":"402","cantidad":1,"feteado":false}]') ->> 'total')::numeric = 28155 as ok;
select 'centavos: 1,90 + 15% = 2,19', (public.registrar_pedido(gen_random_uuid(), '', '',
  '[{"id":"403","cantidad":3,"feteado":true}]') ->> 'total')::numeric = 6.57 as ok;
select 'caja por kilo: redondea la caja y despues el recargo', (public.registrar_pedido(gen_random_uuid(), '', '',
  '[{"id":"404","cantidad":2,"feteado":true}]') ->> 'total')::numeric = 8050.80 as ok;
select 'sin precio: no rompe', (public.registrar_pedido(gen_random_uuid(), '', '',
  '[{"id":"405","cantidad":1,"feteado":true}]') ->> 'total')::numeric = 0 as ok;
select 'ya viene en fetas: rechazado', pg_temp.debe_fallar($$select public.registrar_pedido(gen_random_uuid(),'','','[{"id":"402","cantidad":1,"feteado":true}]')$$, 'servicio de feteado');
select 'otro producto: rechazado', pg_temp.debe_fallar($$select public.registrar_pedido(gen_random_uuid(),'','','[{"id":"300","cantidad":1,"feteado":true}]')$$, 'servicio de feteado');
select 'feteado como texto: rechazado', pg_temp.debe_fallar($$select public.registrar_pedido(gen_random_uuid(),'','','[{"id":"400","cantidad":1,"feteado":"si"}]')$$, 'formato esperado');
select 'un precio o recargo mandado por el celular se ignora', (public.registrar_pedido(gen_random_uuid(), '', '',
  '[{"id":"400","cantidad":1,"feteado":true,"precio":1,"recargo_porcentaje":0}]') ->> 'total')::numeric = 26927.25 as ok;
select 'puerta verificada: tambien', (public.registrar_pedido_verificado('198.51.100.9', gen_random_uuid(), '', '',
  '[{"id":"400","cantidad":1,"feteado":true}]') ->> 'total')::numeric = 26927.25 as ok;
select 'anon no llama las funciones internas', not has_function_privilege('anon', 'public._registrar_pedido(text, uuid, text, text, jsonb)', 'execute')
  and not has_function_privilege('anon', 'public._admite_feteado(text)', 'execute') as ok;

rollback;
