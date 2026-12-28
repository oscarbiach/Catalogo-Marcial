/* eslint-disable no-console */
/**
 * Pruebas de regresion del catalogo publico (auditoria H01-H18).
 *
 * Levanta docs/ en un servidor local y simula Supabase y Apps Script con
 * Playwright: no toca produccion ni registra pedidos reales.
 *
 *   NODE_PATH=$(npm root -g) node pruebas/regresion.js
 *
 * Requiere el paquete `playwright` (global o local) y Chromium. En GitHub
 * corre solo en cada PR (.github/workflows/pruebas.yml).
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { chromium } = require('playwright');

const RAIZ = path.join(__dirname, '..', 'docs');
const SB = 'https://tdyekqddpchjjiuhglhv.supabase.co';
const TIPOS = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

// ── Datos de prueba ────────────────────────────────────────────────────
const AHORA = new Date().toISOString();
function filasSupabase() {
  return [
    { id: '105', nombre: 'Pan de campo', precio: 1624, moneda: 'ARS', unidades_caja: 20, solo_caja: true, kg_caja: 0, unidad_precio: 'unidad', categoria: 'Panificados', marca: 'A', imagenes: [], rubros: [], destacado: false, nuevo: false, sin_stock: false, orden: 1, sku: '', descripcion: '', presentacion: '' },
    { id: '200', nombre: 'Cremoso chico', precio: 0.10, moneda: 'ARS', unidades_caja: 0, solo_caja: true, kg_caja: 1.25, unidad_precio: 'kg', categoria: 'Quesos y Lacteos', marca: 'B', imagenes: [], rubros: [], destacado: false, nuevo: false, sin_stock: false, orden: 2, sku: '', descripcion: '', presentacion: '' },
    { id: '300', nombre: 'Mayonesa', precio: 500, moneda: 'ARS', unidades_caja: 0, solo_caja: false, kg_caja: 0, unidad_precio: 'unidad', categoria: 'Mayonesas y Aderezos', marca: 'C', imagenes: [], rubros: [], destacado: false, nuevo: false, sin_stock: false, orden: 3, sku: '', descripcion: '', presentacion: '' },
  ];
}
function configSupabase(sincronizadoEn) {
  return [
    { clave: 'whatsapp', valor: '5491100000000' },
    { clave: 'negocio_nombre', valor: 'Marcial' },
    { clave: '_categorias', valor: JSON.stringify(['Panificados', 'Quesos y Lacteos', 'Mayonesas y Aderezos']) },
    { clave: '_marcas', valor: JSON.stringify(['A', 'B', 'C']) },
    { clave: '_sincronizado_en', valor: JSON.stringify(sincronizadoEn || AHORA) },
  ];
}
// Apps Script: mismo catalogo, SIN soloCaja/kgCaja ni unidades de la lista caja_cerrada (H01).
const APPS_SCRIPT = {
  ok: true, version: 1,
  config: { whatsapp: '5491100000000', negocio_nombre: 'Marcial' },
  categorias: ['Panificados', 'Quesos y Lacteos', 'Mayonesas y Aderezos'], marcas: ['A', 'B', 'C'], rubros: [],
  productos: [
    { id: '105', nombre: 'Pan de campo', precio: 1624, unidadPrecio: 'unidad', unidadesCaja: '', categoria: 'Panificados', marca: 'A' },
    { id: '200', nombre: 'Cremoso chico', precio: 0.10, unidadPrecio: 'kg', categoria: 'Quesos y Lacteos', marca: 'B' },
    { id: '300', nombre: 'Mayonesa', precio: 500, unidadPrecio: 'unidad', categoria: 'Mayonesas y Aderezos', marca: 'C' },
  ],
};

// ── Infraestructura ────────────────────────────────────────────────────
function servidor() {
  return new Promise((listo) => {
    const s = http.createServer((req, res) => {
      const ruta = path.join(RAIZ, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html'));
      if (!ruta.startsWith(RAIZ) || !fs.existsSync(ruta)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': TIPOS[path.extname(ruta)] || 'application/octet-stream' });
      fs.createReadStream(ruta).pipe(res);
    });
    s.listen(0, '127.0.0.1', () => listo(s));
  });
}

/**
 * Prepara una pagina con las fuentes simuladas.
 * opciones.supabase: 'ok' | 'caido' | 'colgado'
 * opciones.registro: (cuerpo) => { status, body }
 */
async function abrir(navegador, base, opciones) {
  const o = Object.assign({ supabase: 'ok', registro: null, storage: null, demoraSupabase: 0, sincronizadoEn: null, extra: [], ruta: '/index.html' }, opciones);
  const contexto = o.contexto || await navegador.newContext({ serviceWorkers: 'block' });
  const registros = [];
  await contexto.route(/(?:drive|maps)\.google\.com|googleusercontent|wa\.me|whatsapp/, (r) => r.fulfill({ status: 204, body: '' }));
  await contexto.route(SB + '/rest/v1/**', async (r) => {
    const url = r.request().url();
    if (url.includes('/rpc/registrar_pedido')) {
      const cuerpo = JSON.parse(r.request().postData() || '{}');
      registros.push(cuerpo);
      const resp = o.registro ? o.registro(cuerpo) : { status: 200, body: { id: 'x', ref: cuerpo.p_ref, total: 0, duplicado: registros.length > 1 } };
      return r.fulfill({ status: resp.status, contentType: 'application/json', body: JSON.stringify(resp.body) });
    }
    if (o.supabase === 'caido') return r.fulfill({ status: 503, body: 'caido' });
    if (o.supabase === 'colgado') return; // nunca responde
    if (o.demoraSupabase) await new Promise((x) => setTimeout(x, o.demoraSupabase));
    const cuerpo = url.includes('/productos') ? filasSupabase().concat(o.extra) : configSupabase(o.sincronizadoEn).concat(o.config || []);
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(cuerpo) });
  });
  await contexto.route(/script\.google\.com/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o.appsScript || APPS_SCRIPT) }));
  if (o.storage) {
    await contexto.addInitScript((datos) => {
      if (sessionStorage.getItem('__sembrado')) return;
      sessionStorage.setItem('__sembrado', '1');
      Object.keys(datos).forEach((k) => localStorage.setItem(k, datos[k]));
    }, o.storage);
  }
  const pagina = await contexto.newPage();
  const errores = [];
  pagina.on('pageerror', (e) => errores.push(e.message));
  await pagina.goto(base + o.ruta, { waitUntil: 'domcontentloaded' });
  return { pagina, contexto, registros, errores };
}

const casos = [];
function caso(nombre, fn) { casos.push({ nombre, fn }); }
caso('La política de scripts coincide con el tema y el mapa de módulos', async () => {
  const { createHash } = require('node:crypto');
  const html = fs.readFileSync(path.join(RAIZ, 'index.html'), 'utf8').replace(/\r\n?/g, '\n');
  const meta = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
  assert.ok(meta && meta.index < html.indexOf('<script'), 'Falta la política antes de los scripts');
  const directivas = meta[1].split(';').map(d => d.trim());
  const hashes = Array.from(html.matchAll(/<script(?: type="importmap")?>([\s\S]*?)<\/script>/g),
    m => "'sha256-" + createHash('sha256').update(m[1]).digest('base64') + "'");
  assert.equal(hashes.length, 2);
  assert.equal(directivas.find(d => d.startsWith('script-src ')),
    "script-src 'self' https://challenges.cloudflare.com " + hashes.join(' '));
  for (const d of ['base-uri', 'form-action', 'object-src']) assert.ok(directivas.includes(d + " 'none'"));
});


async function sumar(pagina, id, veces) {
  for (let i = 0; i < (veces || 1); i++) {
    await pagina.locator('#grilla .pieza[data-id="' + id + '"] [data-accion="sumar"]').click();
  }
}
async function esperarCatalogo(pagina) {
  await pagina.locator('#grilla .pieza[data-id="105"]').waitFor();
}

// ── Casos ──────────────────────────────────────────────────────────────
caso('Una foto nueva conserva el fondo transparente en la grilla y la ficha', async (nav, base) => {
  const idFoto = 'foto-nueva-con-alfa';
  const producto = { ...filasSupabase()[0], id: 'foto-prueba', nombre: 'Producto de prueba', imagenes: [idFoto] };
  const { pagina, contexto } = await abrir(nav, base, { extra: [producto] });
  const original = 'https://lh3.googleusercontent.com/d/' + idFoto + '=w1000-rw-v1';
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEElEQVR4nGNgQAb/GRj+AwAFDQH/OH1KHAAAAABJRU5ErkJggg==', 'base64');
  function esperarFoto(selector, url) {
    return pagina.waitForFunction(({ selector, url }) => {
      // La actualización del catálogo puede reemplazar la tarjeta durante la descarga.
      const img = document.querySelector(selector);
      return img && img.currentSrc === url && img.complete && img.naturalWidth === 2 && img.naturalHeight === 2;
    }, { selector, url });
  }
  try {
    await pagina.route(original, r => r.fulfill({ contentType: 'image/png', body: png }));
    await pagina.reload();
    const tarjeta = pagina.locator('.pieza[data-id="foto-prueba"]');
    const foto = tarjeta.locator('img');
    await foto.evaluate(img => img.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await esperarFoto('.pieza[data-id="foto-prueba"] img', original);
    await tarjeta.locator('.pieza-nombre').click();
    await esperarFoto('#ficha-img', original);
    // Si falla el primer enlace, la tarjeta debe recuperar los bytes originales.
    const respaldo = 'https://drive.google.com/uc?export=view&id=' + idFoto;
    await pagina.route(original, r => r.abort());
    await pagina.route(respaldo, r => r.fulfill({ contentType: 'image/png', body: png }));
    await pagina.reload();
    await foto.evaluate(img => img.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await esperarFoto('.pieza[data-id="foto-prueba"] img', respaldo);
  } finally {
    await contexto.close();
  }
});

caso('El aceite y el KALIS Golden muestran sus fotos en destacados cuando Drive falla', async (nav, base) => {
  const fotos = [
    ['5', '1F9cGQOEuMJZ4G1bZ2R_trcRV2C3_wwPG', 'aceite-girasol-5l.png'],
    ['211', '1Hojk8uT01pqQ-ebYw8W28UPLy7MloENm', 'kalis-liso-golden-10cm.png'],
  ];
  const contexto = await nav.newContext({ serviceWorkers: 'block' });
  try {
    await contexto.route('https://lh3.googleusercontent.com/**', r => r.abort());
    await contexto.route('https://drive.google.com/uc?**', r => r.abort());
    const extra = fotos.map(([id, foto]) => ({ ...filasSupabase()[0], id, imagenes: [foto] }));
    const { pagina } = await abrir(nav, base, { contexto, extra });
    for (const [id, , archivo] of fotos) {
      const img = pagina.locator('#destacados-pista [data-id="' + id + '"] img');
      await img.scrollIntoViewIfNeeded();
      await pagina.waitForFunction(({ id, archivo }) => {
        const imagen = document.querySelector('#destacados-pista [data-id="' + id + '"] img');
        return imagen.currentSrc.endsWith('/assets/img/productos/' + archivo) &&
          imagen.naturalWidth === 933 && imagen.naturalHeight === 1400;
      }, { id, archivo });
    }
  } finally { await contexto.close(); }
});

caso('H01 Supabase: el 105 se pide por caja de 20 y el subtotal es de la caja', async (nav, base) => {
  const { pagina, errores } = await abrir(nav, base);
  await esperarCatalogo(pagina);
  assert.match(await pagina.locator('.pieza[data-id="105"] .pieza-unit').innerText(), /caja de 20/);
  await sumar(pagina, '105');
  await pagina.locator('#carrito').click();
  assert.match(await pagina.locator('#pedido-total').innerText(), /32\.480/);
  assert.deepStrictEqual(errores, []);
});

caso('La busqueda queda en la URL y sobrevive una recarga', async (nav, base) => {
  const { pagina } = await abrir(nav, base, { ruta: '/index.html?buscar=pan' });
  await esperarCatalogo(pagina);
  assert.strictEqual(await pagina.locator('#buscar').inputValue(), 'pan');
  assert.deepStrictEqual(await pagina.locator('#grilla .pieza-nombre').allTextContents(), ['Pan de campo']);
  await pagina.reload();
  await esperarCatalogo(pagina);
  assert.strictEqual(await pagina.locator('#buscar').inputValue(), 'pan');
  assert.match(pagina.url(), /[?&]buscar=pan/);
});

caso('H01 Respaldo sin reglas conocidas: modo consulta, sin carrito y con aviso', async (nav, base) => {
  const { pagina } = await abrir(nav, base, { supabase: 'caido' });
  await esperarCatalogo(pagina);
  await pagina.locator('#aviso-datos').waitFor({ state: 'visible' });
  assert.match(await pagina.locator('#aviso-datos').innerText(), /respaldo/);
  assert.strictEqual(await pagina.locator('#grilla [data-accion="sumar"]').count(), 0);
  assert.strictEqual(await pagina.locator('#carrito').isHidden(), true);
});

caso('H01 Respaldo con reglas de una visita anterior: mantiene caja de 20 y $32.480', async (nav, base) => {
  const contexto = await nav.newContext({ serviceWorkers: 'block' });
  const reglas = JSON.stringify({ guardadoEn: Date.now(), reglas: { '105': { u: 20, kg: 0 }, '200': { u: 0, kg: 1.25 } } });
  const { pagina } = await abrir(nav, base, { contexto, supabase: 'caido', storage: { catalogo_reglas_caja_v1: reglas } });
  await esperarCatalogo(pagina);
  await pagina.waitForFunction(() => document.querySelector('.pieza[data-id="105"] .pieza-unit'));
  assert.match(await pagina.locator('.pieza[data-id="105"] .pieza-unit').innerText(), /caja de 20/);
  await sumar(pagina, '105');
  await pagina.locator('#carrito').click();
  assert.match(await pagina.locator('#pedido-total').innerText(), /32\.480/);
  await contexto.close();
});

caso('H01 Respaldo con contrato 2 (reglas en la planilla): caja de 20 sin reglas guardadas', async (nav, base) => {
  const contrato2 = JSON.parse(JSON.stringify(APPS_SCRIPT));
  contrato2.contrato = 2;
  contrato2.productos[0].soloCaja = true; contrato2.productos[0].unidadesCaja = 20; contrato2.productos[0].kgCaja = 0;
  contrato2.productos[1].soloCaja = true; contrato2.productos[1].kgCaja = 1.25;
  const { pagina } = await abrir(nav, base, { supabase: 'caido', appsScript: contrato2 });
  await esperarCatalogo(pagina);
  assert.match(await pagina.locator('.pieza[data-id="105"] .pieza-unit').innerText(), /caja de 20/);
  assert.strictEqual(await pagina.locator('#aviso-datos').isHidden(), true);
  await sumar(pagina, '200', 3);
  await pagina.locator('#carrito').click();
  assert.match(await pagina.locator('#pedido-lineas .pedido-subtotal').innerText(), /0,39/);
});

caso('H02 Enviar: registra con p_ref, muestra "registrado" y reenviar no cambia la ref', async (nav, base) => {
  const { pagina, registros } = await abrir(nav, base);
  await esperarCatalogo(pagina);
  await sumar(pagina, '300', 2);
  await pagina.locator('#carrito').click();
  await pagina.getByRole('radio', { name: 'Retiro' }).check();
  const href = await pagina.locator('#pedido-enviar').getAttribute('href');
  assert.match(decodeURIComponent(href), /Ref: [0-9A-F]{8}/);
  await pagina.locator('#pedido-enviar').click();
  await pagina.locator('#enviado-registro').filter({ hasText: 'registrado' }).waitFor();
  assert.match(await pagina.locator('#pedido-vista-enviado h3').innerText(), /listo en whatsapp/i);
  await pagina.locator('#enviado-volver').click();
  await pagina.locator('#pedido-enviar').click();
  await pagina.waitForFunction(() => document.querySelector('#enviado-registro').textContent.includes('registrado'));
  assert.strictEqual(registros.length, 2);
  assert.strictEqual(registros[0].p_ref, registros[1].p_ref);
  assert.deepStrictEqual(registros[0].p_items, [{ id: '300', cantidad: 2 }]);
  // Cambiar el pedido genera otra ref
  await pagina.locator('#enviado-volver').click();
  await pagina.locator('#pedido-lineas [data-accion="sumar"]').click();
  await pagina.locator('#pedido-enviar').click();
  await pagina.waitForFunction(() => document.querySelector('#enviado-registro').textContent.includes('registrado'));
  assert.notStrictEqual(registros[2].p_ref, registros[0].p_ref);
});

caso('H02 Registro rechazado (HTTP 400) se informa, no se presenta como exito', async (nav, base) => {
  const { pagina } = await abrir(nav, base, {
    registro: () => ({ status: 400, body: { message: 'Algunos productos ya no estan disponibles.', hint: 'productos_no_disponibles' } }),
  });
  await esperarCatalogo(pagina);
  await sumar(pagina, '300');
  await pagina.locator('#carrito').click();
  await pagina.getByRole('radio', { name: 'Retiro' }).check();
  await pagina.locator('#pedido-enviar').click();
  await pagina.locator('#enviado-registro.alerta').waitFor();
  assert.match(await pagina.locator('#enviado-registro').innerText(), /ya no estan disponibles/);
});

caso('H03 Con Turnstile activo: el pedido va a la Edge Function con el token', async (nav, base) => {
  const contexto = await nav.newContext({ serviceWorkers: 'block' });
  // config.js con la clave publica cargada
  await contexto.route(/config\.js/, async (r) => {
    const original = await r.fetch();
    const texto = (await original.text()) + "\nwindow.CATALOGO_CONFIG.TURNSTILE = { siteKey: 'clave-publica-de-prueba' };";
    await r.fulfill({ status: 200, contentType: 'text/javascript', body: texto });
  });
  // Widget de Cloudflare simulado: entrega un token al renderizar
  let renderizados = 0, reseteos = 0;
  await contexto.exposeFunction('__contar', (que) => { if (que === 'render') renderizados++; else reseteos++; });
  await contexto.route(/challenges\.cloudflare\.com/, (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body:
    "window.turnstile = { render: function (sel, o) { window.__contar('render'); setTimeout(function () { o.callback('token-123'); }); return 'w1'; }," +
    " reset: function () { window.__contar('reset'); } };" }));
  const funciones = [];
  await contexto.route(SB + '/functions/v1/registrar-pedido', (r) => {
    funciones.push(JSON.parse(r.request().postData() || '{}'));
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'p1', total: 1000, duplicado: false }) });
  });
  const { pagina, registros } = await abrir(nav, base, { contexto });
  await esperarCatalogo(pagina);
  await sumar(pagina, '300', 2);
  await pagina.locator('#carrito').click();
  await pagina.getByRole('radio', { name: 'Retiro' }).check();
  await pagina.waitForFunction(() => window.turnstile);
  await pagina.waitForTimeout(100);
  await pagina.locator('#pedido-enviar').click();
  await pagina.locator('#enviado-registro').filter({ hasText: 'registrado' }).waitFor();
  assert.strictEqual(registros.length, 0, 'no tiene que ir directo a la base');
  assert.strictEqual(funciones.length, 1);
  assert.strictEqual(funciones[0].token, 'token-123');
  assert.deepStrictEqual(funciones[0].p_items, [{ id: '300', cantidad: 2 }]);
  assert.strictEqual(renderizados, 1);
  assert.strictEqual(reseteos, 1, 'el token se usa una sola vez');
  await contexto.close();
});

caso('H05 Cache con forma invalida no bloquea la carga', async (nav, base) => {
  const mala = JSON.stringify({ esquema: 2, guardadoEn: Date.now(), datos: { ok: true, config: {}, productos: {} } });
  const vieja = JSON.stringify({ guardadoEn: Date.now(), datos: { ok: true, productos: {} } });
  const { pagina, errores } = await abrir(nav, base, { storage: { catalogo_datos_v2: mala, catalogo_datos_v1: vieja } });
  await esperarCatalogo(pagina);
  assert.deepStrictEqual(errores, []);
});

caso('H06 Sincronizacion parada hace 5 h: aviso visible', async (nav, base) => {
  const { pagina } = await abrir(nav, base, { sincronizadoEn: new Date(Date.now() - 5 * 3600e3).toISOString() });
  await esperarCatalogo(pagina);
  await pagina.locator('#aviso-datos').waitFor({ state: 'visible' });
  assert.match(await pagina.locator('#aviso-datos').innerText(), /ultima vez/);
});

caso('H08 Cantidad guardada de 5000 se recorta a 999', async (nav, base) => {
  const { pagina } = await abrir(nav, base, { storage: { catalogo_pedido_v1: JSON.stringify({ '300': 5000 }) } });
  await esperarCatalogo(pagina);
  await pagina.locator('#carrito').click();
  assert.strictEqual(await pagina.locator('#pedido-lineas .paso-valor').inputValue(), '999');
});

caso('H09 Caja por kilo: 0,10 x 1,25 kg x 3 cajas = $0,39 (igual que la base)', async (nav, base) => {
  const { pagina } = await abrir(nav, base);
  await esperarCatalogo(pagina);
  await sumar(pagina, '200', 3);
  await pagina.locator('#carrito').click();
  assert.match(await pagina.locator('#pedido-lineas .pedido-subtotal').innerText(), /0,39/);
});

caso('H11 Supabase colgado: entra el respaldo antes de 12 s', async (nav, base) => {
  const t0 = Date.now();
  const { pagina } = await abrir(nav, base, { supabase: 'colgado' });
  await pagina.locator('#grilla .pieza[data-id="105"]').waitFor({ timeout: 12000 });
  assert.ok(Date.now() - t0 < 12000);
});

caso('H12 Nota de 300 caracteres de emojis: el enlace no pasa el limite', async (nav, base) => {
  const { pagina } = await abrir(nav, base);
  await esperarCatalogo(pagina);
  await sumar(pagina, '300');
  await pagina.locator('#carrito').click();
  await pagina.getByRole('radio', { name: 'Retiro' }).check();
  await pagina.locator('#pedido-nombre').fill('\u{1F600}'.repeat(200));
  await pagina.locator('#pedido-nota').fill('\u{1F600}'.repeat(200));
  const href = await pagina.locator('#pedido-enviar').getAttribute('href');
  assert.ok(href.split('?text=')[1].length <= 3500, 'largo ' + href.length);
  assert.strictEqual((await pagina.locator('#pedido-nota').inputValue()).length <= 300, true);
});

caso('H15 Dos pestanias: lo que suma una aparece en la otra', async (nav, base) => {
  const { pagina, contexto } = await abrir(nav, base);
  await esperarCatalogo(pagina);
  const otra = await contexto.newPage();
  await otra.goto(base + '/index.html');
  await esperarCatalogo(otra);
  await sumar(pagina, '300');
  await otra.waitForFunction(() => document.querySelector('#carrito-cuenta').textContent === '1');
  await sumar(otra, '105');
  await pagina.waitForFunction(() => document.querySelector('#carrito-cuenta').textContent === '2');
});

caso('PWA Sin conexion: la segunda visita abre con el catalogo guardado', async (nav, base) => {
  const contexto = await nav.newContext();   // con Service Worker habilitado
  const { pagina, errores } = await abrir(nav, base, { contexto });
  await esperarCatalogo(pagina);
  await pagina.evaluate(() => navigator.serviceWorker.ready);
  // La cascara quedo guardada: index, CSS, JS y fuente.
  await pagina.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  const guardados = await pagina.evaluate(async () => {
    const claves = (await caches.keys()).filter(k => k.startsWith('catalogo-cascara-'));
    const archivos = await Promise.all(claves.map(async k => (await caches.open(k)).keys()));
    return archivos.flat().map(r => r.url);
  });
  for (const parte of ['index.html', 'app.js', 'contrato.js', 'pedido.js', 'inicio.js', 'atencion.js', 'styles.css', 'config.js', 'manrope-latin-var.woff2']) {
    assert.ok(guardados.some((u) => u.includes(parte)), 'falta en la cache: ' + parte);
  }
  await contexto.setOffline(true);
  await pagina.reload();
  await esperarCatalogo(pagina);
  assert.match(await pagina.locator('.pieza[data-id="105"] .pieza-unit').innerText(), /caja de 20/);
  assert.deepStrictEqual(errores, []);
  await contexto.close();
});

caso('H18 Filtro elegido sobre la cache se conserva al llegar el catalogo fresco', async (nav, base) => {
  const contexto = await nav.newContext({ serviceWorkers: 'block' });
  const p1 = await abrir(nav, base, { contexto });
  await esperarCatalogo(p1.pagina);
  await p1.pagina.close();
  // Segunda visita: pinta la cache y la red tarda 1,5 s
  await contexto.unrouteAll();
  const { pagina } = await abrir(nav, base, { contexto, demoraSupabase: 1500 });
  await esperarCatalogo(pagina);
  await pagina.locator('#filtro-categoria').selectOption('Panificados');
  await pagina.waitForTimeout(2200);
  assert.strictEqual(await pagina.locator('#filtro-categoria').inputValue(), 'Panificados');
  assert.strictEqual(await pagina.locator('#grilla .pieza').count(), 1);
  await contexto.close();
});

caso('Filtros: las tarjetas por categoría y los selectores usan las mismas categorías', async (nav, base) => {
  const extra = ['Aceites', 'Carnes', 'Congelados'].map((categoria, i) => ({
    ...filasSupabase()[0], id: String(801+i), categoria,
  }));
  const { pagina, errores } = await abrir(nav, base, {extra});
  await esperarCatalogo(pagina);
  assert.strictEqual(await pagina.locator('.rail select:visible').count(), 3);
  assert.strictEqual(await pagina.locator('#rubros, [data-rubro]').count(), 0);
  const tarjetas = pagina.locator('#accesos-categorias button');
  const opciones = await pagina.locator('#filtro-categoria option:not([value=""])').allTextContents();
  assert.deepStrictEqual((await tarjetas.allTextContents()).sort(), opciones.sort());
  assert.equal(await pagina.locator('#accesos-categorias button:visible').count(), 5);
  await pagina.getByRole('button', {name: 'Ver todas', exact: true}).click();
  assert.equal(await pagina.locator('#accesos-categorias button:visible').count(), 6);
  await pagina.getByRole('button', {name: 'Ver menos', exact: true}).click();
  assert.equal(await pagina.locator('#accesos-categorias button:visible').count(), 5);
  await pagina.locator('#filtro-categoria').selectOption('Mayonesas y Aderezos');
  assert.deepStrictEqual(await pagina.locator('#grilla .pieza').evaluateAll((els) => els.map((e) => e.dataset.id)), ['300']);
  await pagina.locator('#filtro-categoria').selectOption('');
  assert.strictEqual(await pagina.locator('#grilla .pieza').count(), 6);
  assert.deepStrictEqual(errores, []);
});

caso('Modo oscuro apagado: con el telefono en oscuro el sitio queda claro y sin interruptor', async (nav, base) => {
  const contexto = await nav.newContext({ serviceWorkers: 'block', colorScheme: 'dark' });
  await contexto.addInitScript(() => localStorage.setItem('catalogo_tema_v1', 'oscuro'));
  const { pagina } = await abrir(nav, base, { contexto });
  await esperarCatalogo(pagina);
  assert.strictEqual(await pagina.evaluate(() => document.documentElement.dataset.theme), 'light');
  assert.strictEqual(await pagina.locator('#tema').isHidden(), true);
  const fondo = await pagina.evaluate(() => getComputedStyle(document.body).backgroundColor);
  assert.notStrictEqual(fondo, 'rgb(19, 20, 23)');
  await contexto.close();
});

caso('Contacto: el numero del pie es una pastilla que abre WhatsApp', async (nav, base) => {
  const { pagina } = await abrir(nav, base);
  await esperarCatalogo(pagina);
  const pastilla = pagina.locator('#contacto #pie-whatsapp');
  assert.strictEqual(await pastilla.isVisible(), true);
  assert.match(await pastilla.getAttribute('href'), /^https:\/\/wa\.me\/5491100000000\?text=/);
  assert.strictEqual(await pagina.locator('#pie-whatsapp-numero').innerText(), '+54 9 11 0000-0000');
});

// Mensaje pedido por el usuario (19/10/2026): Ref y Cliente arriba, sin numerar, "(Esperando confirmación...)" al final,
// y la panceta con servicio de feteado (+15 % por kg) aclarado en cada línea. La que ya viene en fetas no lo ofrece.
const PANCETAS = [
  { id: '400', nombre: 'Panceta ahumada - Bosio', precio: 23415, moneda: 'ARS', unidades_caja: 0, solo_caja: false, kg_caja: 0, unidad_precio: 'kg', categoria: 'Fiambres', marca: 'Bosio', imagenes: [], rubros: [], destacado: false, nuevo: false, sin_stock: false, orden: 4, sku: 'BOS-004', descripcion: '', presentacion: '' },
  { id: '401', nombre: 'Panceta Ahumada - Klein', precio: 14287, moneda: 'ARS', unidades_caja: 0, solo_caja: false, kg_caja: 0, unidad_precio: 'kg', categoria: 'Fiambres', marca: 'Klein', imagenes: [], rubros: [], destacado: false, nuevo: false, sin_stock: false, orden: 5, sku: 'KLE-003', descripcion: '', presentacion: '' },
  { id: '402', nombre: 'Panceta ahumada en fetas al vacio - Bosio', precio: 28155, moneda: 'ARS', unidades_caja: 0, solo_caja: false, kg_caja: 0, unidad_precio: 'kg', categoria: 'Fiambres', marca: 'Bosio', imagenes: [], rubros: [], destacado: false, nuevo: false, sin_stock: false, orden: 6, sku: 'BOS-005', descripcion: '', presentacion: '' },
];
caso('Mensaje: formato nuevo y servicio de feteado solo en la panceta', async (nav, base) => {
  const { pagina, registros, errores } = await abrir(nav, base, {
    extra: PANCETAS, registro: () => ({ status: 200, body: { id: 'x', total: 44357.30, duplicado: false } }),
  });
  await esperarCatalogo(pagina);
  // Ficha de la panceta: casilla de feteado; se suma ya feteada
  await pagina.locator('#grilla .pieza[data-id="400"]').click();
  await pagina.locator('#ficha-feteado-caja').waitFor({ state: 'visible' });
  assert.match(await pagina.locator('#ficha-feteado-caja').innerText(), /Servicio de feteado\s+\(\+15% por kg\)/);
  await pagina.locator('#ficha-feteado').check();
  if (process.env.CAPTURAS) await pagina.screenshot({ path: path.join(process.env.CAPTURAS, 'ficha-feteado.png') });
  await pagina.locator('#ficha-agregar').click();
  await pagina.keyboard.press('Escape');
  // La que ya viene en fetas y la mayonesa no ofrecen feteado
  await pagina.locator('#grilla .pieza[data-id="402"]').click();
  await pagina.locator('#ficha-agregar').waitFor({ state: 'visible' });
  assert.strictEqual(await pagina.locator('#ficha-feteado-caja').isHidden(), true);
  await pagina.keyboard.press('Escape');
  await sumar(pagina, '401'); await sumar(pagina, '300', 2);
  await pagina.locator('#carrito').click();
  await pagina.getByRole('radio', { name: 'Retiro' }).check();
  await pagina.locator('#pedido-nombre').fill('Elos');
  // Carrito: casilla en las dos pancetas, marcada solo en la de Bosio; el subtotal suma el 15 %
  assert.strictEqual(await pagina.locator('#pedido-lineas [data-accion="feteado"]').count(), 2);
  assert.strictEqual(await pagina.locator('.pedido-linea[data-id="400"] [data-accion="feteado"]').isChecked(), true);
  assert.match(await pagina.locator('.pedido-linea[data-id="400"] .pedido-subtotal').innerText(), /26\.927,25/);
  const texto = async () => decodeURIComponent((await pagina.locator('#pedido-enviar').getAttribute('href')).split('text=')[1]);
  let t = await texto();
  const lineas = t.split('\n');
  assert.match(lineas[0], /^\*Pedido - Marcial\*$/);
  assert.match(lineas[1], /^Ref: [0-9A-F]{8}$/);
  assert.strictEqual(lineas[2], 'Modalidad: Retiro');
  assert.strictEqual(lineas[3], 'Cliente: Elos');
  assert.strictEqual(lineas[4], '');
  assert.ok(!/^\d+\. /m.test(t), 'sin numerar: ' + t);
  assert.match(t, /Panceta ahumada - Bosio \(BOS-004\)\n   1 kg - \$\s?26\.927,25\n   Feteada \(\+15%\)/);
  assert.match(t, /Panceta Ahumada - Klein \(KLE-003\)\n   1 kg - \$\s?14\.287\n   Sin fetear/);
  assert.match(t, /Mayonesa\n   2 unidades - \$\s?1\.000(\n|$)/);
  assert.match(t, /\*Total estimado: \$\s?42\.214,25\*\n\(Esperando confirmación de la cotización\)$/);
  if (process.env.CAPTURAS) await pagina.screenshot({ path: path.join(process.env.CAPTURAS, 'carrito-feteado.png') });
  // Cambiar el feteado desde el carrito actualiza el mensaje y es otro pedido (otra ref)
  const ref1 = lineas[1];
  await pagina.locator('.pedido-linea[data-id="401"] [data-accion="feteado"]').check();
  t = await texto();
  assert.match(t, /Panceta Ahumada - Klein \(KLE-003\)\n   1 kg - \$\s?16\.430,05\n   Feteada \(\+15%\)/);
  assert.notStrictEqual(t.split('\n')[1], ref1);
  // El registro manda ids, cantidades y qué va feteado, nunca precios ni recargos
  await pagina.locator('#pedido-enviar').click();
  await pagina.locator('#enviado-registro').filter({ hasText: 'registrado' }).waitFor();
  assert.deepStrictEqual(registros[0].p_items.slice().sort((a, b) => a.id.localeCompare(b.id)), [
    { id: '300', cantidad: 2 }, { id: '400', cantidad: 1, feteado: true }, { id: '401', cantidad: 1, feteado: true },
  ]);
  // Mismo total que calcula la base (pruebas/sql/feteado.sql): no hay aviso de diferencia
  assert.strictEqual(await pagina.locator('#enviado-registro').innerText(), 'Pedido registrado.');
  assert.deepStrictEqual(errores, []);
});

caso('Entrega: umbral en pesos, descuento, retiro sin mínimo y misma modalidad en registro y WhatsApp', async (nav, base) => {
  const { pagina, registros, errores } = await abrir(nav, base, {
    storage: { catalogo_pedido_v1: '{"300":99}' },
    config: [{ clave: 'direccion', valor: 'Dirección de prueba 15' }],
  });
  await esperarCatalogo(pagina);
  await pagina.locator('#carrito').click();
  const enviar = pagina.locator('#pedido-enviar');
  assert.strictEqual(await enviar.getAttribute('href'), null);
  assert.match(await pagina.locator('#pedido-entrega-info').innerText(), /Elegí envío o retiro/);
  await pagina.getByRole('radio', { name: 'Envío' }).check();
  assert.match(await pagina.locator('#pedido-envio-faltante').innerText(), /500/);
  assert.strictEqual(await pagina.locator('#pedido-copiar').isDisabled(), true);
  await pagina.locator('#pedido-lineas [data-accion="sumar"]').click(); // 100 × $500
  assert.match(decodeURIComponent(await enviar.getAttribute('href')), /Modalidad: Envío/);
  await pagina.locator('#pedido-codigo').fill('CYBERMARCIAL');
  assert.strictEqual(await enviar.getAttribute('href'), null);
  assert.match(await pagina.locator('#pedido-envio-faltante').innerText(), /5\.000/);
  await pagina.locator('#pedido-elegir-retiro').click();
  assert.match(await pagina.locator('#pedido-entrega-info').innerText(), /Dirección de prueba 15.*sábados de 9:00 a 13:00/);
  assert.match(decodeURIComponent(await enviar.getAttribute('href')), /Total con descuento:.*45\.000/);
  await pagina.locator('#pedido-codigo').fill('ARC1');
  await pagina.locator('#pedido-nota').fill('Reservar para mañana');
  assert.match(decodeURIComponent(await enviar.getAttribute('href')), /Referido por Angel/);
  await enviar.click();
  await pagina.locator('#enviado-registro').filter({ hasText: 'registrado' }).waitFor();
  assert.strictEqual(registros[0].p_nota, 'Modalidad: Retiro\nReservar para mañana');
  assert.strictEqual(registros[0].p_codigo, 'ARC1');
  assert.deepStrictEqual(errores, []);
});

caso('Entrega: un precio faltante, monedas distintas o precios ocultos requieren cotización', async (nav, base) => {
  for (const variante of ['sin-precio', 'otra-moneda', 'ocultos']) {
    const extra = { ...filasSupabase()[2], id: '999', precio: variante === 'sin-precio' ? null : 60000, moneda: variante === 'otra-moneda' ? 'USD' : 'ARS' };
    const { pagina, contexto, registros } = await abrir(nav, base, {
      extra: [extra], config: variante === 'ocultos' ? [{ clave: 'mostrar_precios', valor: 'no' }] : [],
      storage: { catalogo_pedido_v1: '{"300":101,"999":1}', catalogo_modalidad_v1: 'envio' },
    });
    await esperarCatalogo(pagina);
    await pagina.locator('#carrito').click();
    assert.strictEqual(await pagina.locator('#pedido-enviar').getAttribute('href'), null, variante);
    assert.match(await pagina.locator('#pedido-envio-faltante').innerText(), /cotizar/);
    assert.strictEqual(await pagina.locator('#pedido-consulta').isVisible(), true);
    assert.strictEqual(await pagina.locator('#pedido-copiar').isDisabled(), true);
    await pagina.locator('#pedido-elegir-retiro').click();
    assert.match(await pagina.locator('#pedido-enviar').getAttribute('href'), /wa\.me/);
    assert.strictEqual(registros.length, 0);
    await contexto.close();
  }
});

caso('Portada: dirección y título, categorías con acentos, enlaces anteriores y ranking', async (nav, base) => {
  const queso = { ...filasSupabase()[1], id: '777', nombre: 'Queso especial', categoria: 'Quesos y Lácteos', rubros: ['Pizzeria'] };
  const { pagina, errores } = await abrir(nav, base, { extra: [queso], config: [
    { clave: '_categorias', valor: '["Panificados","Quesos y Lácteos"]' },
    { clave: 'banner_titulo', valor: 'Texto del panel' }, { clave: 'direccion', valor: 'Dirección de prueba 15' },
    { clave: 'destacados_catalogo', valor: '["777"]' },
  ] });
  await esperarCatalogo(pagina);
  assert.strictEqual(await pagina.locator('#banner-titulo').innerText(), 'Texto del panel');
  assert.match(decodeURIComponent(await pagina.locator('#como-llegar').getAttribute('href')), /Dirección de prueba 15/);
  assert.strictEqual(await pagina.locator('#destacados-pista article').first().getAttribute('data-id'), '105');
  assert.strictEqual(await pagina.locator('#destacados-titulo').textContent(), 'Los más pedidos del catálogo');
  assert.strictEqual(await pagina.locator('#destacados button').filter({hasText:'Ver recomendados por Marcial'}).count(), 0);
  await pagina.goto(base + '/index.html?rubro=' + encodeURIComponent('Pizzería'));
  await pagina.locator('#grilla .pieza[data-id="777"]').waitFor();
  assert.deepStrictEqual(await pagina.locator('#grilla .pieza-nombre').allTextContents(), ['Queso especial']);
  await pagina.reload();
  await pagina.locator('#grilla .pieza[data-id="777"]').waitFor();
  assert.strictEqual(await pagina.locator('#grilla .pieza').count(), 1);
  await pagina.locator('#ver-todo').click();
  assert.equal(await pagina.locator('#catalogo-destacados + section#categorias-fotos + #catalogo-filtros').count(), 1);
  await pagina.getByRole('button', { name: 'Quesos y Lácteos' }).click();
  assert.strictEqual(await pagina.locator('#filtro-categoria').inputValue(), 'Quesos y Lácteos');
  assert.deepStrictEqual(await pagina.locator('#grilla .pieza-nombre').allTextContents(), ['Queso especial']);
  await pagina.locator('.marca-pie').click();
  assert.ok(await pagina.locator('#inicio').isVisible());
  assert.strictEqual(await pagina.locator('#grilla .pieza').count(), 4);
  assert.deepStrictEqual(errores, []);
});

caso('El precio principal, la unidad agregada y el orden por precio coinciden', async (nav, base) => {
  const extra = { ...filasSupabase()[0], id: '888', sku: 'P888', nombre: 'Pan suelto', precio: 3600,
    solo_caja: false, unidades_caja: 10 };
  const { pagina } = await abrir(nav, base, { extra: [extra], ruta: '/index.html?buscar=pan' });
  await esperarCatalogo(pagina);
  await pagina.locator('#orden').selectOption('precio-asc');
  assert.deepStrictEqual(await pagina.locator('#grilla .pieza-nombre').allTextContents(), ['Pan suelto', 'Pan de campo']);
  const porCaja = pagina.locator('#grilla [data-id="105"]');
  assert.match(await porCaja.locator('.pieza-precio').innerText(), /32\.480/);
  assert.match(await porCaja.locator('.pieza-unit').innerText(), /1\.624 por unidad/);
  await pagina.locator('#grilla [data-id="888"] .pieza-nombre').click();
  assert.match(await pagina.locator('#ficha-precio').innerText(), /3\.600[\s\S]*por unidad[\s\S]*36\.000/);
});

caso('Cerrar y abrir el catálogo conserva el filtro y el pedido, y una recarga vuelve a mostrarlo', async (nav, base) => {
  const { pagina, errores } = await abrir(nav, base);
  await esperarCatalogo(pagina);
  const cerrar = pagina.getByRole('button', {name:'Cerrar catálogo'});
  const abrirLista = pagina.getByRole('button', {name:'Abrir catálogo'});
  const resultados = pagina.locator('#catalogo-resultados');
  assert.ok(await resultados.isVisible());
  await pagina.locator('#filtro-categoria').selectOption('Panificados');
  await sumar(pagina, '105');
  await cerrar.click();
  assert.ok(await resultados.isHidden());
  assert.equal(await abrirLista.getAttribute('aria-expanded'), 'false');
  assert.ok(await pagina.locator('#preguntas-frecuentes').isVisible());
  await abrirLista.press('Enter');
  assert.equal(await pagina.locator('#filtro-categoria').inputValue(), 'Panificados');
  assert.equal(await pagina.locator('#carrito-cuenta').textContent(), '1');
  await cerrar.click();
  await pagina.reload();
  await esperarCatalogo(pagina);
  assert.equal(await cerrar.getAttribute('aria-expanded'), 'true');
  await cerrar.click();
  await pagina.getByRole('link', {name:'Ver catálogo'}).click();
  assert.ok(await resultados.isVisible());
  await cerrar.click();
  await pagina.getByRole('button', {name:'Panificados', exact:true}).click();
  assert.ok(await resultados.isVisible());
  await cerrar.click();
  await pagina.locator('#buscar').fill('pan');
  await pagina.locator('#grilla .pieza').first().waitFor();
  assert.deepStrictEqual(await pagina.locator('#grilla .pieza-nombre').allTextContents(), ['Pan de campo']);
  assert.deepStrictEqual(errores, []);
});

caso('Celular: portada, ayuda al pie, burbuja de contacto y acceso al pedido desde destacados', async (nav, base) => {
  const ctx = await nav.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  try {
    const { pagina, errores } = await abrir(nav, base, { contexto: ctx });
    await esperarCatalogo(pagina);
    assert.equal(await pagina.locator('body > header.barra + #inicio').count(), 1);
    assert.ok(await pagina.locator('.barra .marca').isVisible());
    assert.equal(await pagina.locator('.barra nav, .barra ul, .marcial-ticker, .preview-nav, #barra-inferior, #assistant-open').count(), 0);
    await pagina.locator('#abrir-buscar').click();
    await pagina.locator('#buscar').fill('pan');
    await pagina.waitForURL('**/*?buscar=pan');
    assert.match(await pagina.locator('#grilla').innerText(), /pan/i);
    await pagina.locator('#cerrar-buscar').click();
    assert.equal(await pagina.locator('#abrir-buscar').getAttribute('aria-expanded'), 'false');
    assert.equal(await pagina.locator('#buscar').inputValue(), '');
    await pagina.locator('#inicio').waitFor({ state: 'visible' });
    assert.equal(await pagina.locator('#inicio + #como-comprar + #catalogo-destacados').count(), 1);
    assert.ok(await pagina.locator('#inicio #ver-lista').isVisible());
    const guia = pagina.locator('#como-comprar video');
    assert.ok(await guia.isVisible());
    assert.equal(await guia.getAttribute('src'), 'assets/img/guia.mp4?v=2');
    assert.ok(await guia.evaluate(v => !v.controls && v.playsInline && !v.autoplay));
    assert.ok(await pagina.getByRole('button', { name: 'Reproducir guía de compra' }).isVisible());
    // La portada anterior tenía un segundo botón amarillo dibujado debajo del subtítulo.
    const tienePlayDibujado = await guia.evaluate(async video => {
      const foto = new Image();
      foto.src = video.poster;
      await foto.decode();
      const lienzo = document.createElement('canvas');
      lienzo.width = 192;
      lienzo.height = 108;
      const ctx = lienzo.getContext('2d');
      ctx.drawImage(foto, 0, 0, 192, 108);
      const franjaInferior = ctx.getImageData(0, 85, 192, 23).data;
      return franjaInferior.some((rojo, i) => i % 4 === 0 && rojo > 200 && franjaInferior[i + 1] > 145 && franjaInferior[i + 2] < 120);
    });
    assert.equal(tienePlayDibujado, false, 'El único botón de reproducción debe ser el del reproductor');
    await pagina.locator('#como-comprar a').click();
    assert.ok(pagina.url().endsWith('#preguntas-frecuentes'));
    assert.equal(await pagina.locator('#whatsapp-flotante').getAttribute('href'), await pagina.locator('#pie-whatsapp').getAttribute('href'));
    await pagina.locator('#destacados-pista [data-accion="sumar"]').first().click();
    // El acceso al pedido también funciona desde la portada.
    await pagina.evaluate(() => window.scrollTo(0, 0));
    assert.equal(await pagina.locator('.barra [aria-controls="pedido"]').count(), 0);
    await pagina.locator('#carrito').click();
    assert.ok(await pagina.locator('#pedido').isVisible());
    assert.ok(await pagina.locator('#whatsapp-flotante').isHidden());
    assert.deepStrictEqual(errores, []);
  } finally { await ctx.close(); }
});

// Navegadores viejos: se sacan del navegador de prueba las funciones que no tienen, y se hace un pedido entero.
const FUNCIONES_QUE_FALTAN = {
  'iPhone con iOS 15.4 a 16.3 o Chrome 93 a 110': () => {
    delete String.prototype.toWellFormed; delete String.prototype.isWellFormed;
    delete Array.prototype.toSorted; delete Array.prototype.toReversed; delete Array.prototype.with;
  },
  'iPhone anterior a iOS 15.4 o Chrome anterior al 93': () => {
    delete String.prototype.toWellFormed; delete String.prototype.isWellFormed;
    delete Array.prototype.toSorted; delete Array.prototype.toReversed; delete Array.prototype.with;
    delete Object.hasOwn; delete Array.prototype.at; delete String.prototype.at;
    delete Array.prototype.findLast; delete Array.prototype.findLastIndex;
    delete window.structuredClone; delete Crypto.prototype.randomUUID;
  },
};
Object.entries(FUNCIONES_QUE_FALTAN).forEach(([cual, sacar]) => {
  caso('Celular viejo (' + cual + '): sumar, enviar y recargar', async (nav, base) => {
    const contexto = await nav.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    try {
      await contexto.addInitScript(sacar);
      const { pagina, registros, errores } = await abrir(nav, base, { contexto });
      await esperarCatalogo(pagina);
      await sumar(pagina, '300', 2);
      await pagina.locator('#carrito').click();
      await pagina.getByRole('radio', { name: 'Retiro' }).check();
      // El recorte a 300 deja un emoji cortado al medio: el enlace se tiene que armar igual.
      await pagina.locator('#pedido-nombre').evaluate((campo) => {
        campo.value = 'a'.repeat(299) + '\u{1F600}';
        campo.dispatchEvent(new Event('input', { bubbles: true }));
      });
      const href = await pagina.locator('#pedido-enviar').getAttribute('href');
      assert.match(decodeURIComponent(href), /Mayonesa/);
      await pagina.locator('#pedido-enviar').click();
      await pagina.locator('#enviado-registro').filter({ hasText: 'registrado' }).waitFor();
      assert.deepStrictEqual(registros[0].p_items, [{ id: '300', cantidad: 2 }]);
      await pagina.reload();
      await esperarCatalogo(pagina);
      assert.strictEqual(await pagina.locator('#carrito-cuenta').textContent(), '2');
      assert.strictEqual(await pagina.locator('#estado-error').isHidden(), true);
      assert.deepStrictEqual(errores, []);
    } finally { await contexto.close(); }
  });
});

// ── Pedidos repetidos: cambiar algo despues de enviar ───────────────────
const enviarPedido = async (pagina) => {
  await pagina.locator('#pedido-enviar').click();
  await pagina.locator('#enviado-registro').filter({ hasText: 'registrado' }).waitFor();
};
const mensajeDe = async (pagina) => decodeURIComponent(await pagina.locator('#pedido-enviar').getAttribute('href'));
const cortaDe = (registro) => registro.p_ref.slice(0, 8).toUpperCase();

caso('Repetidos: sumar algo despues de enviar avisa que reemplaza al pedido anterior', async (nav, base) => {
  const { pagina, registros } = await abrir(nav, base);
  await esperarCatalogo(pagina);
  await sumar(pagina, '300', 2);
  await pagina.locator('#carrito').click();
  await pagina.getByRole('radio', { name: 'Retiro' }).check();
  assert.ok(!(await mensajeDe(pagina)).includes('Reemplaza'));
  assert.ok(await pagina.locator('#pedido-reemplaza').isHidden());
  await enviarPedido(pagina);
  assert.ok(!registros[0].p_nota.includes('Reemplaza'));

  // Recargar no lo olvida: es lo que pasa al volver de WhatsApp en el celular
  await pagina.reload();
  await esperarCatalogo(pagina);
  await sumar(pagina, '105');
  await pagina.locator('#carrito').click();
  assert.match(await pagina.locator('#pedido-reemplaza').innerText(), new RegExp(cortaDe(registros[0])));
  assert.ok((await mensajeDe(pagina)).includes('Reemplaza al pedido: ' + cortaDe(registros[0])));
  await enviarPedido(pagina);
  assert.notStrictEqual(registros[1].p_ref, registros[0].p_ref);
  assert.ok(registros[1].p_nota.includes('Reemplaza al pedido: ' + cortaDe(registros[0])));

  // Reintentar el segundo sin cambios: misma ref y mismo aviso
  await pagina.locator('#enviado-volver').click();
  await enviarPedido(pagina);
  assert.deepStrictEqual(registros[2], registros[1]);

  // Un tercer cambio reemplaza al segundo, no al primero
  await pagina.locator('#enviado-volver').click();
  await pagina.locator('#pedido-lineas [data-accion="sumar"]').first().click();
  await enviarPedido(pagina);
  assert.ok(registros[3].p_nota.includes('Reemplaza al pedido: ' + cortaDe(registros[1])));
});

caso('Repetidos: cambiar nombre o nota despues de enviar llega a la base; antes no cambia la ref', async (nav, base) => {
  const { pagina, registros } = await abrir(nav, base);
  await esperarCatalogo(pagina);
  await sumar(pagina, '300');
  await pagina.locator('#carrito').click();
  await pagina.getByRole('radio', { name: 'Retiro' }).check();
  const refDe = async () => /Ref: ([0-9A-F]{8})/.exec(await mensajeDe(pagina))[1];
  const refInicial = await refDe();
  await pagina.locator('#pedido-nota').fill('Paso a las 10');
  assert.strictEqual(await refDe(), refInicial);
  await enviarPedido(pagina);
  assert.strictEqual(cortaDe(registros[0]), refInicial);

  await pagina.locator('#enviado-volver').click();
  await pagina.locator('#pedido-nota').fill('Paso a las 18');
  await enviarPedido(pagina);
  assert.notStrictEqual(registros[1].p_ref, registros[0].p_ref);
  assert.ok(registros[1].p_nota.includes('Paso a las 18'));
  assert.ok(registros[1].p_nota.includes('Reemplaza al pedido: ' + refInicial));

  await pagina.locator('#enviado-volver').click();
  await pagina.locator('#pedido-nombre').fill('PRUEBA');
  await enviarPedido(pagina);
  assert.notStrictEqual(registros[2].p_ref, registros[1].p_ref);
  assert.strictEqual(registros[2].p_cliente, 'PRUEBA');
});

caso('Repetidos: un pedido nuevo o uno de hace mas de 3 horas no reemplaza a nada', async (nav, base) => {
  const { pagina, registros } = await abrir(nav, base);
  await esperarCatalogo(pagina);
  await sumar(pagina, '300');
  await pagina.locator('#carrito').click();
  await pagina.getByRole('radio', { name: 'Retiro' }).check();
  await enviarPedido(pagina);
  await pagina.locator('#enviado-nuevo').click();
  await sumar(pagina, '105');
  await pagina.locator('#carrito').click();
  await pagina.getByRole('radio', { name: 'Retiro' }).check();
  assert.ok(!(await mensajeDe(pagina)).includes('Reemplaza'));
  await enviarPedido(pagina);
  assert.ok(!registros[1].p_nota.includes('Reemplaza'));

  // Volvio al pedido, lo dejo abierto y lo cambia al otro dia
  await pagina.locator('#enviado-volver').click();
  await pagina.evaluate(() => {
    const e = JSON.parse(localStorage.getItem('catalogo_ultimo_envio_v1'));
    e.cuando -= 4 * 3600 * 1000;
    localStorage.setItem('catalogo_ultimo_envio_v1', JSON.stringify(e));
  });
  await pagina.reload();
  await esperarCatalogo(pagina);
  await sumar(pagina, '105');
  await pagina.locator('#carrito').click();
  assert.ok(await pagina.locator('#pedido-reemplaza').isHidden());
  assert.ok(!(await mensajeDe(pagina)).includes('Reemplaza'));
});

caso('Buscador: "mayonesas" y "cremosos" encuentran el producto en singular', async (nav, base) => {
  const { pagina, errores } = await abrir(nav, base);
  await esperarCatalogo(pagina);
  for (const [texto, id] of [['mayonesas', '300'], ['kremosos', '200']]) {
    await pagina.locator('#buscar').fill(texto);
    await pagina.waitForFunction((id) => {
      const piezas = [...document.querySelectorAll('#grilla .pieza')].map(p => p.dataset.id);
      return piezas.length === 1 && piezas[0] === id;
    }, id);
  }
  await pagina.locator('#buscar').fill('inexistente');
  await pagina.locator('#estado-vacio').waitFor();
  assert.deepStrictEqual(errores, []);
});

// ── Pedidos largos ──────────────────────────────────────────────────────
caso('Pedido largo: conserva los precios mientras entran y avisa cuando falta algo', async (nav, base) => {
  const extra = Array.from({ length: 100 }, (_, i) => ({ ...filasSupabase()[2], id: 'l' + i, sku: 'L' + i,
    nombre: 'Queso cremoso marca numero ' + i, precio: 1234.5 + i }));
  async function conProductos(cuantos) {
    const pedido = {};
    extra.slice(0, cuantos).forEach((p) => { pedido[p.id] = 2; });
    const { pagina, contexto, registros } = await abrir(nav, base, { extra, storage: { catalogo_pedido_v1: JSON.stringify(pedido) } });
    await esperarCatalogo(pagina);
    await pagina.locator('#carrito').click();
    await pagina.getByRole('radio', { name: 'Retiro' }).check();
    const enlace = (await pagina.locator('#pedido-enviar').getAttribute('href')).split('?text=')[1];
    assert.ok(enlace.length <= 3500, 'largo ' + enlace.length);
    return { pagina, contexto, registros, texto: decodeURIComponent(enlace) };
  }
  const listados = (texto) => (texto.match(/Queso cremoso marca numero/g) || []).length;

  let p = await conProductos(40);
  assert.strictEqual(listados(p.texto), 40);
  assert.strictEqual((p.texto.match(/2x Queso cremoso marca numero \d+ - \$ ?[\d.,]+/g) || []).length, 40);
  assert.ok(await p.pagina.locator('#pedido-largo').isHidden());
  await p.contexto.close();

  p = await conProductos(60);
  assert.strictEqual(listados(p.texto), 60);
  assert.ok(p.texto.includes('Va sin precio por producto'));
  assert.match(await p.pagina.locator('#pedido-largo').innerText(), /sin el precio de cada producto/);
  await p.contexto.close();

  p = await conProductos(100);
  const afuera = 100 - listados(p.texto);
  assert.ok(afuera > 0);
  assert.ok(p.texto.includes('...y ' + afuera + ' productos mas'));
  assert.match(await p.pagina.locator('#pedido-largo').innerText(), new RegExp(afuera + ' productos no entran'));
  await p.pagina.locator('#pedido-enviar').click();
  assert.match(await p.pagina.locator('#enviado-largo').innerText(), new RegExp(afuera + ' productos no entran'));
  await p.pagina.locator('#enviado-registro').filter({ hasText: 'registrado' }).waitFor();
  assert.strictEqual(p.registros[0].p_items.length, 100);   // la base recibe todo
  await p.contexto.close();
});

caso('Enviar sin poder: señala si falta elegir envío o retiro, o llegar al mínimo', async (nav, base) => {
  const contexto = await nav.newContext({ viewport: { width: 390, height: 600 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  const { pagina, registros } = await abrir(nav, base, { contexto });
  await esperarCatalogo(pagina);
  for (const id of ['300', '105', '200']) await sumar(pagina, id);
  await pagina.locator('#pedido-lineas').evaluate((e) => { e.style.minHeight = '900px'; });
  await pagina.locator('#carrito').click();
  const falta = pagina.locator('#pedido-entrega.falta');
  await pagina.locator('#pedido-enviar').click();
  await falta.waitFor();
  assert.match(await pagina.locator('#aviso').innerText(), /Falta elegir envío o retiro/);
  assert.ok(await falta.evaluate((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }));

  await pagina.getByRole('radio', { name: 'Envío' }).check();
  await pagina.locator('#pedido-enviar').click();
  assert.match(await pagina.locator('#aviso').innerText(), /Te faltan .* para el envío/);
  assert.strictEqual(await pagina.evaluate(() => document.activeElement.id), 'pedido-elegir-retiro');
  assert.strictEqual(registros.length, 0);

  // Al resolverlo se apaga; el nombre sigue siendo optativo
  await pagina.locator('#pedido-elegir-retiro').click();
  assert.strictEqual(await falta.count(), 0);
  await pagina.locator('#pedido-enviar').click();
  await pagina.locator('#enviado-registro').filter({ hasText: 'registrado' }).waitFor();
  assert.strictEqual(registros[0].p_cliente, '');
  await contexto.close();
});

// ── Boton "atras" del celular ───────────────────────────────────────────
const oculto = (pagina, sel) => pagina.locator(sel).waitFor({ state: 'hidden' });
const visible = (pagina, sel) => pagina.locator(sel).waitFor({ state: 'visible' });
// goBack() de Playwright espera una carga; aca el historial se mueve sin recargar.
const mover = (pagina, n) => pagina.evaluate((n) => history.go(n), n);
const paneles = (pagina) => pagina.evaluate(() => (history.state && history.state.paneles) || 0);

caso('Atras: cierra la ficha y el pedido sin salir del sitio ni perder la busqueda', async (nav, base) => {
  const { pagina, errores } = await abrir(nav, base, { ruta: '/index.html?buscar=mayonesa' });
  await pagina.locator('.pieza[data-id="300"]').waitFor();
  const largo = await pagina.evaluate(() => history.length);
  await pagina.locator('.pieza[data-id="300"] .pieza-nombre').click();
  await visible(pagina, '#ficha');
  assert.match(pagina.url(), /\?buscar=mayonesa#p=300$/);
  await mover(pagina, -1);
  await oculto(pagina, '#ficha');
  assert.match(pagina.url(), /index\.html\?buscar=mayonesa$/);
  assert.strictEqual(await pagina.locator('#buscar').inputValue(), 'mayonesa');

  // De la ficha al pedido se usa una sola entrada
  await pagina.locator('.pieza[data-id="300"] .pieza-nombre').click();
  await pagina.locator('#ficha-agregar').click();
  await pagina.locator('#ficha-agregar').click();
  await visible(pagina, '#pedido');
  await oculto(pagina, '#ficha');
  assert.strictEqual(await paneles(pagina), 1);
  assert.ok(!pagina.url().includes('#p='));
  await mover(pagina, -1);
  await oculto(pagina, '#pedido');
  assert.strictEqual(await pagina.locator('#carrito-cuenta').textContent(), '1');

  // Adelante vuelve a mostrarlo, y cerrar con la X no deja entradas de mas
  await mover(pagina, 1);
  await visible(pagina, '#pedido');
  await pagina.locator('#pedido-cerrar').click();
  await oculto(pagina, '#pedido');
  await pagina.waitForFunction(() => !(history.state && history.state.paneles));
  assert.strictEqual(await pagina.evaluate(() => history.length), largo + 1);
  assert.deepStrictEqual(errores, []);
});

caso('Atras: abrir y cerrar varias veces no acumula, y desde el catalogo se sale del sitio', async (nav, base) => {
  const contexto = await nav.newContext({ serviceWorkers: 'block' });
  const { pagina } = await abrir(nav, base, { contexto });
  await esperarCatalogo(pagina);
  await sumar(pagina, '300');
  await pagina.goto(base + '/index.html?segunda=1');
  await esperarCatalogo(pagina);
  for (let i = 0; i < 3; i++) {
    await pagina.locator('.pieza[data-id="300"] .pieza-nombre').click();
    await visible(pagina, '#ficha');
    // Cerrar y abrir otro panel sin dar tiempo al historial
    await pagina.evaluate(() => { document.querySelector('#ficha-cerrar').click(); });
    await pagina.evaluate(() => { document.querySelector('#carrito').click(); });
    await visible(pagina, '#pedido');
    await pagina.waitForFunction(() => history.state && history.state.paneles === 1);
    await pagina.keyboard.press('Escape');
    await oculto(pagina, '#pedido');
    await pagina.waitForFunction(() => !(history.state && history.state.paneles));
  }
  await pagina.goBack();
  assert.ok(!pagina.url().includes('segunda=1'));
  await contexto.close();
});

caso('Atras: el enlace directo a un producto vuelve al catalogo; recargar no lo rompe', async (nav, base) => {
  const { pagina } = await abrir(nav, base, { ruta: '/index.html#p=300' });
  await visible(pagina, '#ficha');
  await pagina.reload();
  await visible(pagina, '#ficha');
  assert.strictEqual(await paneles(pagina), 1);
  await mover(pagina, -1);
  await oculto(pagina, '#ficha');
  assert.ok(!pagina.url().includes('#p='));
});

caso('Atras: "Sumar productos" desde el pedido lleva al catalogo y no salta de vuelta', async (nav, base) => {
  const contexto = await nav.newContext({ viewport: { width: 390, height: 500 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  const { pagina } = await abrir(nav, base, { contexto });
  await esperarCatalogo(pagina);
  await sumar(pagina, '300');
  await pagina.evaluate(() => window.scrollTo(0, 0));
  await pagina.locator('#carrito').click();
  await pagina.getByRole('radio', { name: 'Envío' }).check();
  await pagina.locator('#pedido-seguir-comprando').click();
  await oculto(pagina, '#pedido');
  await pagina.waitForFunction(() => !(history.state && history.state.paneles));
  await pagina.waitForTimeout(200);
  const arriba = await pagina.locator('#catalogo-filtros').evaluate(e => e.getBoundingClientRect().top);
  assert.ok(Math.abs(arriba) < 200, 'el catalogo quedo a ' + arriba + ' px');
  await contexto.close();
});

caso('Descuento activo en la base: manda el código aparte y muestra el total con descuento', async (nav, base) => {
  const contexto = await nav.newContext({ serviceWorkers: 'block' });
  await contexto.route(/config\.js/, async (r) => {
    const texto = await (await r.fetch()).text();
    await r.fulfill({ status: 200, contentType: 'text/javascript', body: texto + '\nwindow.CATALOGO_CONFIG.CODIGOS_SERVIDOR_ACTIVOS = true;' });
  });
  const { pagina, registros } = await abrir(nav, base, { contexto,
    registro: (c) => ({ status: 200, body: { id: 'x', ref: c.p_ref, total: 1000, codigo: 'CYBERMARCIAL', descuento_importe: 100, total_con_descuento: 900 } }) });
  await esperarCatalogo(pagina);
  await sumar(pagina, '300', 2);
  await pagina.locator('#carrito').click();
  await pagina.getByRole('radio', { name: 'Retiro' }).check();
  await pagina.locator('#pedido-codigo').fill('cybermarcial');
  assert.match(decodeURIComponent(await pagina.locator('#pedido-enviar').getAttribute('href')), /Total con descuento:.*900/);
  await pagina.locator('#pedido-enviar').click();
  await pagina.locator('#enviado-registro').filter({ hasText: 'registrado' }).waitFor();
  assert.match(await pagina.locator('#enviado-registro').innerText(), /CYBERMARCIAL aplicado: -\$\s?100\. Total con descuento: \$\s?900/);
  assert.strictEqual(registros[0].p_codigo, 'CYBERMARCIAL');
  assert.strictEqual(registros[0].p_nota, 'Modalidad: Retiro');
  await contexto.close();
});

// ── Ejecucion ──────────────────────────────────────────────────────────
(async () => {
  const s = await servidor();
  const base = 'http://127.0.0.1:' + s.address().port;
  const navegador = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
  let fallas = 0;
  for (const c of casos) {
    try {
      await c.fn(navegador, base);
      console.log('  ok    ' + c.nombre);
    } catch (err) {
      fallas++;
      console.log('  FALLA ' + c.nombre + '\n        ' + String(err && err.message || err).split('\n').slice(0, 4).join('\n        '));
    }
  }
  await navegador.close();
  s.close();
  console.log('\n' + (casos.length - fallas) + '/' + casos.length + ' casos ok');
  process.exit(fallas ? 1 : 0);
})();
