import { condiciones, estadoRetiro, leerAtencion } from './atencion.js';
import { normalizar, tienePropia } from './contrato.js';

const porId = id => document.getElementById(id);
const rubros = {
  'Pizzería': ['pizzeria', /mozzarella|tomate triturado|aceituna verde/],
  'Hamburguesería': ['hamburgueseria', /hamburgues|cheddar|panceta ahumada|papas.*(swift|one fry)|kalis liso/],
  'Rotisería': ['rotiseria', /milanesa|medallon|papas baston|mozzarella/],
  'Almacén': ['mercado', /queso cremoso|salamin|salame baston|tomate triturado/],
  'Para casa': ['para casa', /vacio|bife ancho|nalga|salame de campo|queso cremoso|chorizo fresco/],
};

export function rubroValido(valor) {
  return tienePropia(rubros, valor) ? valor : '';
}

export function coincideRubro(producto, rubro) {
  if (!rubro) return true;
  const [etiqueta, seleccion] = rubros[rubro];
  return producto.rubros.some(r => normalizar(r) === etiqueta) || seleccion.test(normalizar(producto.nombre));
}

let horario = leerAtencion();
function actualizarHorario() {
  const [estado, detalle] = estadoRetiro(new Date(), horario).split(' · ');
  porId('estado-retiro').textContent = estado;
  porId('detalle-retiro').textContent = detalle;
  porId('atencion').classList.toggle('abierto', estado === 'Abierto ahora');
}

export function configurarInicio(config, enlaceContacto, atencion) {
  horario = atencion;
  actualizarHorario();
  const textos = condiciones(config.direccion, atencion);
  document.querySelectorAll('[data-condicion]').forEach(el => {
    el.textContent = textos[el.dataset.condicion];
  });
  const mapa = porId('mapa-retiro');
  porId('ubicacion').hidden = !textos.domicilio;
  if (textos.domicilio) {
    const consulta = encodeURIComponent(textos.domicilio + ', Argentina');
    const url = 'https://maps.google.com/maps?q=' + consulta + '&z=16&output=embed';
    if (mapa.getAttribute('src') !== url) mapa.src = url;
    porId('como-llegar').href = 'https://www.google.com/maps/search/?api=1&query=' + consulta;
  } else {
    mapa.removeAttribute('src');
  }
  for (const id of ['whatsapp-flotante', 'pedido-consulta']) {
    const enlace = porId(id);
    enlace.hidden = !enlaceContacto;
    if (enlaceContacto) enlace.href = enlaceContacto;
    else enlace.removeAttribute('href');
  }
}

export function iniciarVideoCompra(src) {
  if (!src) return;
  const video = porId('video-compra');
  const control = porId('control-video-compra');
  const texto = porId('texto-video-compra');

  function actualizar() {
    const viendo = !video.paused && !video.ended && !video.error;
    const accion = video.error ? 'Reintentar' : video.ended ? 'Volver a ver' : '';
    texto.textContent = accion;
    texto.hidden = !accion;
    control.toggleAttribute('data-reproduciendo', viendo);
    const nombre = accion || (viendo ? 'Pausar' : video.currentTime > 0 ? 'Continuar' : 'Reproducir');
    control.setAttribute('aria-label', nombre + ' guía de compra');
  }
  for (const evento of ['play', 'pause', 'ended', 'error']) video.addEventListener(evento, actualizar);
  control.addEventListener('click', async () => {
    if (video.error) video.load();
    if (!video.paused && !video.ended) {
      video.pause();
      return;
    }
    if (video.ended) video.currentTime = 0;
    try { await video.play(); } catch { actualizar(); }
  });
  video.src = src;
  porId('reproductor-compra').hidden = false;
}

export function iniciarPortada(quietud) {
  let reloj;
  function programarHora() {
    clearTimeout(reloj);
    if (document.hidden) return;
    actualizarHorario();
    reloj = setTimeout(programarHora, 60000 - Date.now() % 60000);
  }
  document.addEventListener('visibilitychange', programarHora);
  programarHora();

  const pista = porId('destacados-pista');
  function desplazar(direccion) {
    const primera = pista.firstElementChild;
    if (!primera || !primera.nextElementSibling) return;
    const paso = primera.nextElementSibling.offsetLeft - primera.offsetLeft;
    const maximo = pista.scrollWidth - pista.clientWidth;
    let proximo = pista.scrollLeft + direccion * paso;
    if (direccion > 0 && pista.scrollLeft >= maximo - 2) proximo = 0;
    if (direccion < 0 && pista.scrollLeft <= 2) proximo = maximo;
    pista.scrollTo({ left: proximo, behavior: quietud.matches ? 'instant' : 'smooth' });
  }
  porId('dest-anterior').addEventListener('click', () => desplazar(-1));
  porId('dest-siguiente').addEventListener('click', () => desplazar(1));
  const acciones = porId('dest-acciones');
  function medir() { acciones.hidden = pista.scrollWidth <= pista.clientWidth + 2; }
  new ResizeObserver(medir).observe(pista);
  new MutationObserver(medir).observe(pista, { childList: true });
}
