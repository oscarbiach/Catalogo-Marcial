-- La corre correr-local.sh, despues de 04-vuelta-atras.sql. Se deshace al final.
\set ON_ERROR_STOP 1
begin;
insert into productos (id, nombre, precio, publicado, unidad_precio) values ('400', 'Panceta ahumada', 23415, true, 'kg');
set local role anon;
select 'codigos, vuelta atras: registra y conserva el feteado', (public.registrar_pedido(gen_random_uuid(), '', '',
  '[{"id":"400","cantidad":1,"feteado":true}]') ->> 'total')::numeric = 26927.25 as ok;
reset role;
select 'codigos, vuelta atras: una sola version de cada puerta', count(*) = 2 as ok
  from pg_proc where pronamespace = 'public'::regnamespace and proname in ('registrar_pedido', 'registrar_pedido_verificado');
rollback;
