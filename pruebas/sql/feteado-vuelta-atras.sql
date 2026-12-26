-- La corre correr-local.sh. No es para produccion: se deshace al final.
\set ON_ERROR_STOP 1
begin;
insert into productos (id, nombre, precio, publicado, unidad_precio) values ('400', 'Panceta ahumada', 23415, true, 'kg');
select 'vuelta atras: sigue registrando, sin recargo', (public._registrar_pedido('', gen_random_uuid(), '', '',
  '[{"id":"400","cantidad":1,"feteado":true}]') ->> 'total')::numeric = 23415 as ok;
rollback;
