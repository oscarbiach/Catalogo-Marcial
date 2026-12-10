import test from 'node:test';
import assert from 'node:assert/strict';
import { leerAtencion, condiciones, estadoRetiro } from '../../docs/assets/js/atencion.js';
import { totalPedido } from '../../docs/assets/js/pedido.js';

test('Retiro de Santa Fe: límites de viernes, sábado y domingo en hora argentina', () => {
  const casos = [
    ['2026-12-11T11:29Z', 'Abrimos hoy a las 8:30'], ['2026-12-11T11:30Z', 'Abierto ahora'],
    ['2026-12-11T20:00Z', 'mañana a las 9:00'], ['2026-12-12T12:00Z', 'hasta las 13:00'],
    ['2026-12-12T16:00Z', 'el lunes a las 8:30'], ['2026-12-13T16:00Z', 'mañana a las 8:30'],
  ];
  for (const [fecha, esperado] of casos) assert.ok(estadoRetiro(new Date(fecha)).includes(esperado), fecha);
});

test('Config: mínimo válido inclusive, horario y cobertura coherentes en todos los textos', () => {
  const c = leerAtencion({ envio_minimo_ars: '65.000', envio_zonas: 'Centro,Norte', retiro_sabado: '10:00-14:00' });
  assert.strictEqual(c.minimoEnvio, 65000);
  assert.ok(condiciones('Mitre 15', c).minimo.includes('$65.000'));
  assert.ok(condiciones('Mitre 15', c).envios.includes('Centro y Norte'));
  assert.ok(condiciones('Mitre 15', c).retiro.includes('sábados de 10:00 a 14:00'));
  assert.ok(estadoRetiro(new Date('2026-12-12T12:00Z'), c).includes('hoy a las 10:00'));
  assert.strictEqual(leerAtencion({ envio_minimo_ars: '50.00' }).minimoEnvio, 50000);
  assert.strictEqual(leerAtencion({ envio_minimo_ars: '0' }).minimoEnvio, 0);
  assert.strictEqual(leerAtencion({ retiro_sabado: '13:00-9:00' }).retiro[1].desde, 540);
});

test('El total conserva un cero real y queda a confirmar si falta cualquier precio', () => {
  const producto = { moneda: 'ARS' };
  assert.strictEqual(totalPedido([{ producto, subtotal: 0 }]).total, 0);
  assert.strictEqual(totalPedido([{ producto, subtotal: 51000 }, { producto, subtotal: null }]).total, null);
});
