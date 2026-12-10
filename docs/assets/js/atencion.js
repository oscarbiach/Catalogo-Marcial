/* Condiciones confirmadas por el negocio. Los importes del carrito se expresan en ARS.
   La dirección y el número de contacto siguen llegando del panel del catálogo. */
const base = {
  minimoEnvio: 50000,
  localidad: 'Santa Fe',
  diasReparto: 'lunes a sábado',
  zonas: ['Santa Fe', 'Colastiné', 'Rincón', 'Arroyo Leyes', 'Santo Tomé', 'Sauce Viejo'],
  pagos: 'transferencia o efectivo',
  retiro: [
    { dias: [1, 2, 3, 4, 5], nombre: 'lunes a viernes', desde: 510, hasta: 1020 },
    { dias: [6], nombre: 'sábados', desde: 540, hasta: 780 },
  ],
};

// Overrides opcionales de Config. Se validan por campo para que un error de
// escritura no cambie la regla del carrito ni oculte el horario del negocio.
export function leerAtencion(config = {}) {
  const minimo = String(config.envio_minimo_ars ?? '').trim();
  const monto = /^(?:\d+|\d{1,3}(?:\.\d{3})+)$/.test(minimo) ? Number(minimo.replaceAll('.', '')) : NaN;
  const zonas = String(config.envio_zonas || '').split(',').map(z => z.trim()).filter(Boolean);
  const tramos = [config.retiro_lunes_viernes, config.retiro_sabado];
  return {
    ...base,
    minimoEnvio: Number.isSafeInteger(monto) && monto >= 0 ? monto : base.minimoEnvio,
    zonas: zonas.length ? zonas : base.zonas,
    diasReparto: String(config.envio_dias || '').trim() || base.diasReparto,
    pagos: String(config.medios_pago || '').trim() || base.pagos,
    retiro: base.retiro.map((original, i) => {
      const tramo = /^(\d{1,2}):([0-5]\d)\s*[-–]\s*(\d{1,2}):([0-5]\d)$/.exec(String(tramos[i] || '').trim());
      if (!tramo) return original;
      const desde = +tramo[1] * 60 + +tramo[2];
      const hasta = +tramo[3] * 60 + +tramo[4];
      return desde < hasta && hasta <= 1440 ? { ...original, desde, hasta } : original;
    }),
  };
}

function hora(minutos) {
  return Math.floor(minutos / 60) + ':' + String(minutos % 60).padStart(2, '0');
}

const reloj = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Argentina/Cordoba', weekday: 'short',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const dias = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const nombres = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

export function estadoRetiro(fecha = new Date(), atencion = base) {
  const campos = Object.fromEntries(reloj.formatToParts(fecha).map(p => [p.type, p.value]));
  const hoy = dias.indexOf(campos.weekday);
  const minutos = Number(campos.hour) * 60 + Number(campos.minute);
  for (let distancia = 0; distancia < 7; distancia++) {
    const dia = (hoy + distancia) % 7;
    const tramo = atencion.retiro.find(t => t.dias.includes(dia));
    if (!tramo || (!distancia && minutos >= tramo.hasta)) continue;
    if (!distancia && minutos >= tramo.desde) return 'Abierto ahora · Retiro hasta las ' + hora(tramo.hasta);
    const cuando = distancia === 0 ? 'hoy' : distancia === 1 ? 'mañana' : 'el ' + nombres[dia];
    return 'Retiro cerrado · Abrimos ' + cuando + ' a las ' + hora(tramo.desde);
  }
}

export function condiciones(direccion, atencion = base) {
  const minimo = '$' + atencion.minimoEnvio.toLocaleString('es-AR');
  const horario = atencion.retiro.map(t => t.nombre + ' de ' + hora(t.desde) + ' a ' + hora(t.hasta)).join(' y ');
  const zonas = new Intl.ListFormat('es-AR', { type: 'conjunction' }).format(atencion.zonas);
  const lugar = String(direccion || '').trim();
  const domicilio = !lugar || /,\s*santa fe\b/i.test(lugar) ? lugar : lugar + ', ' + atencion.localidad;
  return {
    domicilio,
    retiro: (domicilio ? 'Retirá en ' + domicilio : 'Coordiná el punto de retiro por WhatsApp') +
      ', ' + horario + '. El retiro no tiene mínimo.',
    envios: 'Repartimos de ' + atencion.diasReparto + ' en ' + zonas + '.',
    minimo: atencion.minimoEnvio === 0 ? 'Envío gratis sin mínimo.' :
      'Envío gratis desde ' + minimo + ' después de descuentos. Por debajo de ese importe podés retirar o sumar productos.',
    pagos: 'Podés pagar por ' + atencion.pagos + '.',
  };
}
