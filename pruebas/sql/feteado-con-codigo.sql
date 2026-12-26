-- La corre correr-local.sh. No es para produccion: se deshace al final.
\set ON_ERROR_STOP 1
begin;
insert into productos (id, nombre, precio, publicado, unidad_precio) values ('400', 'Panceta ahumada', 23415, true, 'kg');
select 'feteado con descuento', (r ->> 'total')::numeric = 26927.25 and (r ->> 'total_con_descuento')::numeric = 24234.52 as ok
  from public.registrar_pedido(gen_random_uuid(), '', '', '[{"id":"400","cantidad":1,"feteado":true}]'::jsonb, 'CYBERMARCIAL') r;
rollback;
