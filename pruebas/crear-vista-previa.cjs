/* Genera una copia aislada para revisar el catálogo con datos de lectura reales.
   Uso: node pruebas/crear-vista-previa.cjs <directorio-nuevo-o-de-esta-vista> */
const fs = require('node:fs');
const path = require('node:path');
const origen = path.resolve(__dirname, '../docs');
if (!process.argv[2]) throw new Error('Indicá una carpeta de salida.');
const destino = path.resolve(process.argv[2]);
const marca = path.join(destino, '.vista-marcial');
if (destino === origen || destino.startsWith(origen + path.sep) ||
    (fs.existsSync(destino) && fs.readdirSync(destino).length && !fs.existsSync(marca))) {
  throw new Error('Elegí una carpeta vacía o una vista previa generada por este script.');
}
const leer = nombre => fs.readFileSync(path.join(origen, nombre), 'utf8');
const guardar = (nombre, contenido) => fs.writeFileSync(path.join(destino, nombre), contenido);
fs.mkdirSync(destino, { recursive: true });
fs.cpSync(path.join(origen, 'assets'), path.join(destino, 'assets'), { recursive: true });
guardar('.vista-marcial', 'Vista local del catálogo Marcial\n');
guardar('config.js', leer('config.js') + '\nwindow.CATALOGO_CONFIG.SUPABASE.guardarPedidos = false;\nwindow.CATALOGO_CONFIG.TURNSTILE.siteKey = "";\n');
const aislar = texto => texto.replace(/\bcatalogo_([a-z_]+_v\d+)\b/g, 'vista_integrada_$1');
let app = aislar(leer('assets/js/app.js'));
if (!app.includes("'https://wa.me/'") || !app.includes('  registrarServiceWorker();') ||
    !app.includes("  function anotarPedido(lineas, ref) {")) {
  throw new Error('Cambió el envío o el modo sin conexión. Revisá la simulación antes de abrirla.');
}
app = app.replaceAll("'https://wa.me/'", "'./mensaje-demo.html#'")
  .replace('  registrarServiceWorker();', '')
  .replace('Abrimos WhatsApp con tu pedido (', 'Abrimos el mensaje de prueba (')
  .replace('). Para que nos llegue, toca Enviar en WhatsApp.', ').');
guardar('assets/js/app.js', app);
let html = aislar(leer('index.html'))
  .replace('Pedido listo en WhatsApp', 'Vista previa del pedido')
  .replace('>Enviar por WhatsApp</a>', '>Probar envío por WhatsApp</a>')
  .replace('<header class="barra">', '<aside class="aviso-demo">Vista previa · Los pedidos son de prueba</aside>\n<header class="barra">')
  .replace('</head>', '<style>.aviso-demo{padding:4px 12px;text-align:center;background:var(--m-prueba-fondo);color:var(--m-prueba-tinta);font:700 12px var(--datos)}</style>\n</head>');
guardar('index.html', html);
guardar('mensaje-demo.html', `<!doctype html><html lang="es-AR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Pedido de prueba · Marcial</title>
<link rel="stylesheet" href="assets/marca/tokens.css">
<style>body{margin:24px auto;padding:0 16px;max-width:620px;font:16px/1.55 var(--m-fuente);background:var(--m-fondo);color:var(--m-tinta)}pre{padding:18px;border-radius:14px;background:var(--m-superficie);white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}a{color:var(--m-marino-800)}</style>
<h1>Mensaje de prueba</h1><p>Así recibiría Marcial el detalle por WhatsApp.</p><pre id="texto"></pre><a href="./">Volver al catálogo</a>
<script>const partes=location.hash.split('?');document.getElementById('texto').textContent=new URLSearchParams(partes[1]||'').get('text')||'';</script></html>`);
