/* ===========================================================================
   Catalogo publico
   ---------------------------------------------------------------------------
   Pide el catalogo al Web App de Apps Script y lo dibuja. Para que la primera
   pantalla no dependa de la latencia de Google, se aplica "servir lo guardado
   y revalidar": si hay una copia en localStorage se pinta al instante y en
   paralelo se busca la version fresca.
   =========================================================================== */

import {
  ESQUEMA_CACHE, normalizar, redondear2, comoTexto, comoNumero,
  normalizarCatalogo, aplicarReglasCaja,
  tienePropia, textoBienFormado, coincidePalabra,
} from './contrato.js';
import {
  unidadDe, soloPorCaja, contenidoCaja, precioDeLinea,
  seCuentaPorCaja, totalPedido, conRecargo,
} from './pedido.js';
import { leerAtencion, condiciones } from './atencion.js';
import { iniciarPortada, iniciarVideoCompra, configurarInicio, rubroValido, coincideRubro } from './inicio.js';

(function () {
  'use strict';

  var CFG = window.CATALOGO_CONFIG || {};
  var atencion = leerAtencion();
  // El titulo normal puede venir del catalogo; se conserva para restaurarlo
  // al volver a esta pestana despues del aviso breve "¡Volve!".
  var tituloNormal = document.title;
  // [AUDITORIA H05] v2: la cache guarda solo catalogos ya validados y con
  // version de esquema. Las copias v1 (sin validar) se ignoran.
  var CLAVE_CACHE = 'vista_integrada_datos_v2';
  var CLAVE_CACHE_VIEJA = 'vista_integrada_datos_v1';
  var CLAVE_PEDIDO = 'vista_integrada_pedido_v1';
  var CLAVE_CLIENTE = 'vista_integrada_cliente_v1';
  var CLAVE_ENVIADO = 'vista_integrada_enviado_v1';
  var CLAVE_REF = 'vista_integrada_pedido_ref_v1';
  var CLAVE_FETEADO = 'vista_integrada_feteado_v1';
  var CLAVE_ULTIMO_ENVIO = 'vista_integrada_ultimo_envio_v1';
  var CLAVE_REGLAS_CAJA = 'vista_integrada_reglas_caja_v1';
  var CLAVE_TEMA = 'vista_integrada_tema_v1';
  // El modo oscuro se habilita desde el <meta name="catalogo-modo-oscuro"> de
  // index.html. Con "no" el sitio queda siempre claro y el interruptor oculto.
  var MODO_OSCURO = (function () {
    var meta = document.querySelector('meta[name="catalogo-modo-oscuro"]');
    return !!meta && meta.content === 'si';
  })();

  // Un pedido ya enviado se descarta solo pasado este tiempo. Antes de eso
  // sigue disponible, para que tocar "Enviar" por error no cueste rehacerlo.
  var HORAS_HASTA_OLVIDAR = 3;
  var MAX_CANTIDAD = 999;
  // [AUDITORIA H08] Mismo tope que registrar_pedido en la base.
  var MAX_LINEAS = 100;
  // [AUDITORIA H12] Mismo recorte que hace la base con cliente y nota.
  var MAX_TEXTO_CLIENTE = 300;
  var LIMITE_URL = 3500;
  // [AUDITORIA H11] Cuanto se espera a una fuente antes de pasar al respaldo.
  var MS_LIMITE_FUENTE = 8000;
  var MS_LIMITE_REGISTRO = 10000;
  // [AUDITORIA H06] Pasado este tiempo sin poder refrescar, se avisa que los
  // precios en pantalla son los guardados.
  var MINUTOS_CACHE = Number(CFG.MINUTOS_CACHE) > 0 ? Number(CFG.MINUTOS_CACHE) : 30;
  // La base se sincroniza cada 10 minutos: mas de 2 horas sin sincronizar es
  // una falla de la sincronizacion, no una demora.
  var HORAS_SINCRONIZACION_VIEJA = 2;
  // [AUDITORIA H01] Las reglas de caja cerrada aprendidas de Supabase valen
  // para el respaldo durante este tiempo.
  var DIAS_REGLAS_CAJA = 7;

  var estado = {
    datos: null,
    filtro: { texto: '', categoria: '', marca: '' },
    rubro: '',
    orden: 'destacados',
    visibles: [],
    fichaActual: null,
    fotoToken: 0,
    // El pedido guarda solo { idProducto: cantidad }. Nombre y precio se
    // resuelven contra el catalogo en cada dibujado, asi nunca se muestra un
    // precio viejo ni un producto que ya se dio de baja.
    pedido: {},
    // Productos del pedido que se piden feteados: { idProducto: true }.
    feteado: {},
    enviadoEn: null,
    // [AUDITORIA H02] Referencia unica del intento de pedido. Se mantiene en
    // los reintentos (idempotencia) y se renueva cuando cambia el contenido.
    refPedido: null,
    // Ultimo envio de este pedido: { ref, reemplaza, cuando }. Ver refReemplazada.
    ultimoEnvio: null,
    // [AUDITORIA H06] Cuando se trajo por ultima vez el catalogo de la red.
    ultimaConsulta: 0,
    consultando: null,
    errorConsulta: null,
    // Que hay abierto. No se deduce del DOM: mientras un panel se esta
    // cerrando todavia no esta oculto, y quien pregunte se lleva la respuesta
    // de hace un momento.
    pedidoAbierto: false,
  };

  var $ = function (id) { return document.getElementById(id); };

  // -------------------------------------------------------------------------
  // Utilidades
  // -------------------------------------------------------------------------

  function escapar(texto) {
    return String(texto === null || texto === undefined ? '' : texto)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // Copias locales que ya estaban publicadas para evitar miniaturas opacas.
  var IMAGENES_LOCALES_CON_ALFA = {
    '1r13tNquZOjs4Rf5PVge2DKLBOdh80F7H': 'assets/img/productos/blend-hamburguesa-premium.webp',
    '1ReHcu7slZUdOWw9LX93UnVFr_Sto5Owx': 'assets/img/productos/blend-hamburguesa-comun.webp',
    '1yyVbxm7LnLenS2iKb0YArYZ-aaxwwoRS': 'assets/img/productos/one-fry-bolsa.webp',
    '1F8D6yIA_esyUuDC_W2ahVDxjasNMtFVy': 'assets/img/productos/one-fry-caja.webp'
  };

  function urlImagen(fileId) {
    if (IMAGENES_LOCALES_CON_ALFA[fileId]) return IMAGENES_LOCALES_CON_ALFA[fileId];
    // Unas 20 veces mas liviana que el original (=s0) y conserva el fondo
    // transparente. No bajar de 640: hasta unos 513 px Google puede devolver una
    // miniatura guardada sin transparencia. -rw-v1 es WebP comprimido.
    return 'https://lh3.googleusercontent.com/d/' + encodeURIComponent(fileId) + '=w1000-rw-v1';
  }

  // Drive sigue siendo la fuente principal para reflejar cambios hechos al mismo archivo.
  var RESPALDOS_DE_FOTOS = {
    '1F9cGQOEuMJZ4G1bZ2R_trcRV2C3_wwPG': 'assets/img/productos/aceite-girasol-5l.png',
    '1Hojk8uT01pqQ-ebYw8W28UPLy7MloENm': 'assets/img/productos/kalis-liso-golden-10cm.png'
  };

  function urlImagenAlterna(fileId) {
    if (tienePropia(RESPALDOS_DE_FOTOS, fileId)) return RESPALDOS_DE_FOTOS[fileId];
    return 'https://drive.google.com/uc?export=view&id=' + encodeURIComponent(fileId);
  }

  function formatearPrecio(valor, moneda) {
    if (valor === null || valor === undefined || valor === '') return '';
    try {
      return new Intl.NumberFormat('es-AR', {
        style: 'currency', currency: moneda || 'ARS',
        minimumFractionDigits: valor % 1 === 0 ? 0 : 2,
        maximumFractionDigits: 2,
      }).format(valor);
    } catch (err) {
      return '$ ' + valor;
    }
  }

  /**
   * Oculta un elemento dejandolo salir. La clase dispara la transicion y el
   * plazo la respalda: si la transicion no corre — navegador viejo, pestania
   * en segundo plano, movimiento reducido — el elemento se oculta igual. La
   * animacion nunca decide si algo termina oculto o no.
   */
  function ocultarSuave(el, ms) {
    if (!el || el.hidden) return;
    clearTimeout(el._entrada);
    el.classList.remove('entrando');
    el.classList.add('saliendo');
    clearTimeout(el._salida);
    el._salida = setTimeout(function () {
      el.hidden = true;
      el.classList.remove('saliendo');
    }, ms || 240);
  }

  /**
   * Muestra un elemento haciendolo entrar. La clase con el estado inicial se
   * pone y se saca en el mismo tick, con un recalculo forzado en el medio para
   * que el navegador registre el punto de partida.
   *
   * Que se saque en la misma linea es lo que hace segura la entrada: el estado
   * en reposo del CSS es el visible, asi que si la transicion no llega a
   * correr, el elemento aparece sin animacion. La unica forma de que quede
   * invisible seria que el JS no llegara a la linea de abajo.
   */
  function mostrarSuave(el) {
    if (!el) return;
    clearTimeout(el._salida);
    el.classList.remove('saliendo');
    var estaba = el.hidden;
    el.hidden = false;
    if (!estaba) return;                 // ya estaba a la vista: no rearrancar
    el.classList.add('entrando');
    void el.offsetWidth;                 // recalculo forzado: fija el punto de partida
    el.classList.remove('entrando');

    // Red de seguridad. Sacar la clase fija el destino, pero una transicion
    // igual necesita fotogramas para llegar: si el navegador no los compone
    // — pestania en segundo plano, maquina saturada — el elemento se queda en
    // el valor inicial, que es invisible. Pasado el tiempo de la transicion se
    // apaga un instante y el valor salta al de reposo. Si la transicion si
    // corrio, esto no cambia nada porque ya estaba ahi.
    clearTimeout(el._entrada);
    el._entrada = setTimeout(function () {
      el.classList.add('llego');
      void el.offsetWidth;
      el.classList.remove('llego');
    }, 500);
  }

  var avisoTimer = null;
  function avisar(texto) {
    var caja = $('aviso');
    caja.textContent = texto;
    mostrarSuave(caja);
    clearTimeout(avisoTimer);
    avisoTimer = setTimeout(function () { ocultarSuave(caja, 200); }, 2800);
  }

  function idSeguro(id) {
    return (window.CSS && CSS.escape) ? CSS.escape(id) : String(id).replace(/["\\]/g, '\\$&');
  }

  /** [AUDITORIA H02] uuid v4 para la idempotencia del registro. */
  function nuevoUuid() {
    var c = window.crypto;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
    var b = new Uint8Array(16);
    if (c && c.getRandomValues) c.getRandomValues(b);
    else for (var i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    var h = Array.prototype.map.call(b, function (x) { return (x < 16 ? '0' : '') + x.toString(16); }).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }

  /**
   * [AUDITORIA H11] fetch con tiempo maximo, incluida la lectura del cuerpo.
   * Sin esto, una conexion que queda colgada retiene tambien al respaldo y la
   * pantalla de carga no termina. Nunca rechaza por un HTTP 4xx/5xx: devuelve
   * el estado para que quien llama decida (fetch tampoco lo hace, y no mirar
   * `ok` era parte de H02).
   * @param {string} url
   * @param {RequestInit} opciones
   * @param {number} ms
   * @returns {Promise<{ok: boolean, status: number, cuerpo: *}>}
   */
  function pedirJson(url, opciones, ms) {
    var control = typeof AbortController === 'function' ? new AbortController() : null;
    var reloj = null;
    var vencido = new Promise(function (_, falla) {
      reloj = setTimeout(function () {
        if (control) control.abort();
        falla(new Error('La consulta tardo mas de ' + Math.round(ms / 1000) + ' segundos.'));
      }, ms);
    });
    var conSenal = Object.assign({}, opciones || {}, control ? { signal: control.signal } : {});
    var pedido = fetch(url, conSenal).then(function (r) {
      return r.text().then(function (texto) {
        var cuerpo = null;
        try { cuerpo = texto ? JSON.parse(texto) : null; } catch (err) { cuerpo = null; }
        return { ok: r.ok, status: r.status, cuerpo: cuerpo };
      });
    });
    return Promise.race([pedido, vencido]).then(function (r) {
      clearTimeout(reloj);
      return r;
    }, function (err) {
      clearTimeout(reloj);
      throw err;
    });
  }

  // -------------------------------------------------------------------------
  // Base de datos
  // -------------------------------------------------------------------------

  /**
   * El catalogo vive en dos lados: la planilla, que es donde se edita, y una
   * copia en la base de datos, que es la que lee el sitio. La planilla manda
   * siempre; la copia se rehace sola.
   *
   * Si la base falla o esta apagada, se lee de Apps Script como antes. Por eso
   * volver atras es poner `activo: false` en config.js y nada mas.
   */
  var SB = CFG.SUPABASE || {};

  function supabaseActivo() {
    return !!(SB.activo && SB.URL && SB.ANON);
  }

  function baseActiva() {
    return supabaseActivo();
  }

  /**
   * Lee una tabla de Supabase de a paginas: la API corta en 1000 filas por
   * pedido, y el catalogo puede pasarse. La clave que usa el sitio es la
   * publica (anon): las politicas de la base solo le dejan leer el catalogo.
   */
  var PAGINA_SB = 1000;

  function pedirASupabase(tabla, consulta) {
    var cabeceras = { apikey: SB.ANON, Authorization: 'Bearer ' + SB.ANON };

    function pagina(desde, acumulado) {
      var url = SB.URL + '/rest/v1/' + tabla + '?' + consulta +
        '&limit=' + PAGINA_SB + '&offset=' + desde;
      // [AUDITORIA H11] Cada pagina tiene tiempo maximo.
      return pedirJson(url, { headers: cabeceras }, MS_LIMITE_FUENTE).then(function (r) {
        if (!r.ok) throw new Error('Supabase respondio ' + r.status + '.');
        var filas = r.cuerpo;
        if (!Array.isArray(filas)) throw new Error('Supabase devolvio algo inesperado.');
        acumulado = acumulado.concat(filas);
        if (filas.length < PAGINA_SB || acumulado.length >= 20 * PAGINA_SB) return acumulado;
        return pagina(desde + PAGINA_SB, acumulado);
      });
    }
    return pagina(0, []);
  }

  /**
   * Arma, con lo que devuelve la base, el mismo objeto que devuelve Apps
   * Script. Despues pasa por normalizarCatalogo como cualquier otra fuente.
   */
  function armarDesdeBase(filas, claves) {
    var config = {};
    var listas = {};
    claves.forEach(function (c) {
      if (!c || typeof c.clave !== 'string') return;
      // Las que empiezan con guion bajo no son textos del negocio: son las
      // listas ya ordenadas por el servidor y la fecha de sincronizacion.
      if (c.clave.charAt(0) === '_') {
        try { listas[c.clave.slice(1)] = JSON.parse(c.valor); } catch (err) { /* se ignora */ }
      } else {
        config[c.clave] = c.valor;
      }
    });

    // [AUDITORIA H06] La version es la fecha de la ultima sincronizacion
    // buena, no el momento en que el navegador leyo la base.
    var sincronizadoEn = Date.parse(listas.sincronizado_en || '');

    return {
      ok: true,
      version: isFinite(sincronizadoEn) ? sincronizadoEn : null,
      sincronizadoEn: isFinite(sincronizadoEn) ? sincronizadoEn : null,
      config: config,
      categorias: listas.categorias || [],
      marcas: listas.marcas || [],
      rubros: listas.rubros || [],
      productos: filas.map(function (p) {
        return {
          id: p.id,
          sku: p.sku,
          nombre: p.nombre,
          descripcion: p.descripcion,
          categoria: p.categoria,
          marca: p.marca,
          precio: p.precio,
          moneda: p.moneda,
          unidadesCaja: p.unidades_caja,
          soloCaja: !!p.solo_caja,
          kgCaja: p.kg_caja,
          presentacion: p.presentacion,
          unidadPrecio: p.unidad_precio,
          imagenes: p.imagenes,
          rubros: p.rubros,
          destacado: p.destacado,
          nuevo: p.nuevo,
          sinStock: p.sin_stock,
          orden: p.orden,
        };
      }),
    };
  }

  function pedirCatalogoASupabase() {
    return Promise.all([
      pedirASupabase('productos', 'select=*&order=posicion.asc,nombre.asc'),
      pedirASupabase('config', 'select=clave,valor&order=clave.asc'),
    ]).then(function (partes) {
      // Una publicación vacía es válida cuando se ocultan todas las filas.
      // normalizarCatalogo sigue rechazando respuestas incompletas o inválidas.
      return normalizarCatalogo(armarDesdeBase(partes[0], partes[1]), 'supabase');
    });
  }

  // -------------------------------------------------------------------------
  // Contrato del catalogo
  // -------------------------------------------------------------------------


  // -------------------------------------------------------------------------
  // Reglas de caja cerrada (equivalencia entre fuentes)
  // -------------------------------------------------------------------------

  /**
   * [AUDITORIA H01] Apps Script no devuelve soloCaja ni kgCaja: esas listas
   * viven solo en Supabase. Si el respaldo se usara tal cual, un producto que
   * se vende por caja de 20 pasaria a venderse por unidad (cambian cantidades
   * y totales). Por eso:
   *  - cada lectura buena de Supabase guarda las reglas de caja en el
   *    navegador;
   *  - el respaldo las hereda si son recientes;
   *  - si no hay reglas confiables, el respaldo queda en modo consulta: se ve
   *    el catalogo pero el pedido se arma por WhatsApp, sin inventar una
   *    equivalencia.
   */
  function guardarReglasCaja(datos) {
    if (datos.fuente !== 'supabase') return;
    var reglas = {};
    datos.productos.forEach(function (p) {
      if (p.soloCaja) reglas[p.id] = { u: p.unidadesCaja, kg: p.kgCaja };
    });
    try {
      localStorage.setItem(CLAVE_REGLAS_CAJA, JSON.stringify({ guardadoEn: Date.now(), reglas: reglas }));
    } catch (err) { /* sin almacenamiento: el respaldo queda en modo consulta */ }
  }

  function leerReglasCaja() {
    try {
      var guardado = JSON.parse(localStorage.getItem(CLAVE_REGLAS_CAJA) || 'null');
      if (!guardado || typeof guardado.reglas !== 'object' || !guardado.reglas) return null;
      var edad = Date.now() - Number(guardado.guardadoEn);
      if (!(edad >= 0 && edad < DIAS_REGLAS_CAJA * 24 * 3600 * 1000)) return null;
      return guardado.reglas;
    } catch (err) {
      return null;
    }
  }

  // -------------------------------------------------------------------------
  // Registro del pedido
  // -------------------------------------------------------------------------

  /** Nombre y nota tal como viajan a WhatsApp y a la base (mismo recorte). */
  function datosCliente() {
    return {
      nombre: textoBienFormado(($('pedido-nombre').value || '').trim().slice(0, MAX_TEXTO_CLIENTE)),
      nota: textoBienFormado(($('pedido-nota').value || '').trim().slice(0, MAX_TEXTO_CLIENTE)),
    };
  }

  /** Los codigos se normalizan igual en el navegador y en la base. */
  function normalizarCodigoPedido(valor) {
    return String(valor || '').trim().toUpperCase().replace(/\s+/g, '').slice(0, 32);
  }

  /** Busca el codigo solo para orientar al cliente; la base es la autoridad. */
  function codigoDelPedido() {
    var codigo = normalizarCodigoPedido($('pedido-codigo').value);
    if (!codigo) return null;
    var disponibles = Array.isArray(CFG.CODIGOS_PEDIDO) ? CFG.CODIGOS_PEDIDO : [];
    for (var i = 0; i < disponibles.length; i++) {
      var candidato = disponibles[i] || {};
      if (normalizarCodigoPedido(candidato.codigo) === codigo) return candidato;
    }
    return null;
  }

  /** Total con descuento para la vista y WhatsApp; el servidor lo recalcula. */
  function beneficioDelPedido(lineas) {
    var codigo = codigoDelPedido();
    if (!codigo) return null;
    var porcentaje = codigo.tipo === 'descuento'
      ? Math.max(0, Math.min(100, Number(codigo.porcentaje) || 0)) : 0;
    var total = totalPedido(lineas);
    var importe = total.total === null ? null : redondear2(total.total * porcentaje / 100);
    return {
      codigo: normalizarCodigoPedido(codigo.codigo),
      tipo: codigo.tipo === 'descuento' ? 'descuento' : 'referencia',
      referencia: String(codigo.referencia || '').trim(),
      porcentaje: porcentaje,
      importe: importe,
      total: total.total === null ? null : redondear2(total.total - (importe || 0)),
      moneda: total.moneda,
    };
  }

  function actualizarAyudaCodigo(lineas) {
    var caja = $('pedido-codigo-ayuda');
    var escrito = normalizarCodigoPedido($('pedido-codigo').value);
    var beneficio = beneficioDelPedido(lineas);
    caja.className = 'pedido-codigo-ayuda';
    if (!escrito) { caja.hidden = true; caja.textContent = ''; return; }
    caja.hidden = false;
    if (!beneficio) {
      caja.textContent = 'Vamos a revisar este codigo al recibir el pedido.';
      caja.classList.add('codigo-invalido');
      return;
    }
    if (beneficio.tipo === 'descuento') {
      caja.textContent = beneficio.referencia + (beneficio.importe === null
        ? '.' : ': -' + formatearPrecio(beneficio.importe, beneficio.moneda) + '.');
    } else {
      caja.textContent = beneficio.referencia || 'Codigo de referencia aplicado.';
    }
    caja.classList.add('codigo-valido');
  }

  /**
   * [AUDITORIA H02] Registra el pedido en la base y devuelve el resultado.
   *
   * Antes iba suelto y sin mirar la respuesta: un 400 o un 500 pasaban por
   * exito y cada clic en "Enviar" creaba otro pedido. Ahora:
   *  - viaja con la referencia del intento (p_ref): reintentar no duplica;
   *  - se mira el estado HTTP y el cuerpo del error;
   *  - el resultado se muestra al cliente, pero nunca bloquea WhatsApp, que
   *    es el canal que vale.
   *
   * Solo se mandan ids, cantidades y si va feteado: precio, recargo y total
   * los pone el servidor.
   * @returns {Promise<{estado: 'omitido'|'registrado'|'rechazado'|'sin_conexion', mensaje?: string, codigo?: string, total?: number, duplicado?: boolean}>}
   */
  function anotarPedido(lineas, ref) {
    if (!(supabaseActivo() && SB.guardarPedidos) || !lineas.length) {
      return Promise.resolve({ estado: 'omitido' });
    }
    var cliente = datosCliente();
    var codigo = normalizarCodigoPedido($('pedido-codigo').value);
    var notas = [textoModalidad(), textoReemplazo()];
    // Compatibilidad durante la migracion: el codigo queda registrado aunque
    // la funcion antigua de Supabase todavia no tenga el parametro p_codigo.
    if (codigo && !CFG.CODIGOS_SERVIDOR_ACTIVOS) {
      notas.push('Codigo informado: ' + codigo);
    }
    var cuerpo = {
      p_ref: ref,
      p_cliente: cliente.nombre,
      p_nota: Array.from(notas.concat(cliente.nota).filter(Boolean).join('\n')).slice(0, MAX_TEXTO_CLIENTE).join(''),
      p_items: lineas.map(function (l) {
        var item = { id: String(l.producto.id), cantidad: l.cantidad };
        if (l.feteado) item.feteado = true;
        return item;
      }),
    };
    if (CFG.CODIGOS_SERVIDOR_ACTIVOS) cuerpo.p_codigo = codigo;

    // [AUDITORIA H03] Con la verificacion anti-robots activa, el pedido va a
    // la Edge Function con el token de Turnstile; si no, directo a la base.
    var url = SB.URL + '/rest/v1/rpc/registrar_pedido';
    if (verificacionActiva()) {
      if (!verif.token) {
        return Promise.resolve({
          estado: 'rechazado', codigo: 'verificacion',
          mensaje: 'Todavia no terminamos de verificar que no sos un robot. Toca "Volver a mi pedido" y envialo de nuevo.',
        });
      }
      url = SB.URL + '/functions/v1/registrar-pedido';
      cuerpo.token = verif.token;
    }

    try {
      return pedirJson(url, {
        method: 'POST',
        headers: { apikey: SB.ANON, Authorization: 'Bearer ' + SB.ANON, 'Content-Type': 'application/json' },
        body: JSON.stringify(cuerpo),
        keepalive: true,   // el navegador lo termina aunque la pestania pase a segundo plano
      }, MS_LIMITE_REGISTRO).then(function (r) {
        if (cuerpo.token) renovarVerificacion();   // cada token sirve una sola vez
        var c = r.cuerpo || {};
        if (r.ok && c.id) {
          return {
            estado: 'registrado', total: comoNumero(c.total, null),
            totalConDescuento: comoNumero(c.total_con_descuento, null),
            descuento: comoNumero(c.descuento_importe, null),
            codigoPromocional: comoTexto(c.codigo), duplicado: !!c.duplicado,
          };
        }
        return {
          estado: 'rechazado',
          codigo: comoTexto(c.hint) || 'http_' + r.status,
          mensaje: comoTexto(c.message) || 'El servidor respondio ' + r.status + '.',
        };
      }, function (err) {
        return { estado: 'sin_conexion', mensaje: err && err.message ? err.message : 'Sin conexion.' };
      });
    } catch (err) {
      return Promise.resolve({ estado: 'sin_conexion', mensaje: String(err && err.message || err) });
    }
  }

  // -------------------------------------------------------------------------
  // Verificacion anti-robots (Cloudflare Turnstile)  [AUDITORIA H03]
  // -------------------------------------------------------------------------

  /**
   * Se activa con la clave publica en config.js (TURNSTILE.siteKey). El
   * widget se carga recien al abrir el pedido, no en cada visita, y casi
   * siempre es invisible: solo pide un clic si Cloudflare sospecha. Si no
   * carga, WhatsApp funciona igual; lo unico que no se registra es el pedido.
   */
  var TS = CFG.TURNSTILE || {};
  var verif = { widget: null, token: '', cargando: null };

  function verificacionActiva() {
    return !!(TS.siteKey && supabaseActivo() && SB.guardarPedidos);
  }

  function cargarTurnstile() {
    if (window.turnstile) return Promise.resolve(window.turnstile);
    if (verif.cargando) return verif.cargando;
    verif.cargando = new Promise(function (listo, falla) {
      var s = document.createElement('script');
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      s.async = true;
      s.onload = function () { window.turnstile ? listo(window.turnstile) : falla(new Error('Turnstile no quedo disponible.')); };
      s.onerror = function () { verif.cargando = null; falla(new Error('No cargo la verificacion anti-robots.')); };
      document.head.appendChild(s);
    });
    return verif.cargando;
  }

  function prepararVerificacion() {
    if (!verificacionActiva() || verif.widget !== null || !$('pedido-verificacion')) return;
    cargarTurnstile().then(function (ts) {
      if (verif.widget !== null) return;
      verif.widget = ts.render('#pedido-verificacion', {
        sitekey: TS.siteKey,
        appearance: 'interaction-only',
        language: 'es',
        callback: function (token) { verif.token = token; },
        'expired-callback': function () { verif.token = ''; },
        'error-callback': function () { verif.token = ''; },
      });
    }).catch(function (err) {
      if (window.console) console.warn(err && err.message);
    });
  }

  function renovarVerificacion() {
    verif.token = '';
    if (window.turnstile && verif.widget !== null) {
      try { window.turnstile.reset(verif.widget); } catch (err) { /* se pide uno nuevo al reabrir */ }
    }
  }

  // -------------------------------------------------------------------------
  // Carga de datos
  // -------------------------------------------------------------------------

  /** [AUDITORIA H05] Solo devuelve una cache que vuelve a pasar la validacion. */
  function leerCache() {
    try {
      localStorage.removeItem(CLAVE_CACHE_VIEJA);
      var crudo = localStorage.getItem(CLAVE_CACHE);
      if (!crudo) return null;
      var envoltorio = JSON.parse(crudo);
      if (!envoltorio || envoltorio.esquema !== ESQUEMA_CACHE) throw new Error('Cache de otra version.');
      var datos = normalizarCatalogo(envoltorio.datos, envoltorio.datos && envoltorio.datos.fuente);
      return { datos: datos, guardadoEn: comoNumero(envoltorio.guardadoEn, 0) };
    } catch (err) {
      borrarCache();
      return null;
    }
  }

  function guardarCache(datos) {
    try {
      localStorage.setItem(CLAVE_CACHE, JSON.stringify({ esquema: ESQUEMA_CACHE, guardadoEn: Date.now(), datos: datos }));
    } catch (err) { /* sin espacio o modo privado: funciona igual, sin cache */ }
  }

  function borrarCache() {
    try { localStorage.removeItem(CLAVE_CACHE); } catch (err) { /* nada que hacer */ }
  }

  /**
   * Pide el catalogo a la primera fuente que responda: Supabase, despues
   * Apps Script. El respaldo no es adorno: es lo que hace que apagar una base
   * sea inofensivo. Cada fuente tiene tiempo maximo (H11) y su respuesta se
   * valida antes de aceptarla (H05).
   * @returns {Promise<Catalogo>}
   */
  function pedirCatalogo() {
    var fuentes = [];
    if (supabaseActivo()) fuentes.push(['Supabase', pedirCatalogoASupabase]);
    fuentes.push(['Apps Script', pedirCatalogoAAppsScript]);

    function probar(i) {
      return Promise.resolve().then(fuentes[i][1]).catch(function (err) {
        if (i === fuentes.length - 1) throw err;   // la ultima no tiene respaldo
        if (window.console) console.warn(fuentes[i][0] + ' no respondio, se prueba ' + fuentes[i + 1][0] + ':', err.message);
        return probar(i + 1);
      });
    }
    return probar(0);
  }

  function pedirCatalogoAAppsScript() {
    if (!CFG.API || CFG.API.indexOf('PEGAR_ACA') === 0) {
      return Promise.reject(new Error(
        'Falta configurar la URL del catalogo. Edita docs/config.js y pega ahi la URL del Web App.'));
    }
    var url = CFG.API + (CFG.API.indexOf('?') > -1 ? '&' : '?') + 'action=catalog&t=' + Date.now();
    return pedirJson(url, { method: 'GET', redirect: 'follow' }, MS_LIMITE_FUENTE)
      .then(function (r) {
        if (!r.ok) throw new Error('El servidor respondio ' + r.status + '.');
        var datos = normalizarCatalogo(r.cuerpo, 'apps-script');
        // [AUDITORIA H01] Contrato 2: la planilla ya manda soloCaja y kgCaja,
        // el respaldo cumple el mismo contrato que Supabase y no hace falta
        // heredar reglas guardadas.
        if (datos.contrato >= 2 || !supabaseActivo()) return datos;
        return aplicarReglasCaja(datos, leerReglasCaja());
      });
  }

  /**
   * [AUDITORIA H05] La cache se aplica dentro de un try: si falla, se descarta
   * y la consulta a la red arranca igual. Antes una cache con JSON valido pero
   * forma incorrecta tiraba una excepcion y no se llegaba a pedir nada.
   */
  function iniciar() {
    var pintado = false;
    var cache = leerCache();
    if (cache) {
      try {
        aplicarSeguro(cache.datos);
        pintado = true;
      } catch (err) {
        if (window.console) console.warn('Se descarta el catalogo guardado:', err.message);
        borrarCache();
      }
    }
    if (!pintado) dibujarEsqueletos();
    actualizarAvisoDatos();
    return consultarCatalogo();
  }

  /** Trae el catalogo de la red. Si ya hay una consulta en curso, la reutiliza. */
  function consultarCatalogo() {
    if (estado.consultando) return estado.consultando;
    $('estado-error').hidden = true;

    estado.consultando = pedirCatalogo()
      .then(function (datos) {
        aplicarSeguro(datos);
        guardarReglasCaja(datos);
        guardarCache(datos);    // solo despues de validar y dibujar bien
        estado.ultimaConsulta = Date.now();
        estado.errorConsulta = null;
      })
      .catch(function (err) {
        estado.errorConsulta = err && err.message ? err.message : 'Error desconocido.';
        // [AUDITORIA H06] El error ya no se esconde: si hay datos en pantalla
        // se avisa que pueden estar viejos (actualizarAvisoDatos).
        if (window.console) console.warn('No se pudo actualizar el catalogo:', estado.errorConsulta);
        if (estado.datos) return;
        $('grilla').innerHTML = '';
        $('estado-error-texto').textContent = estado.errorConsulta;
        $('estado-error').hidden = false;
      })
      .then(function () {
        estado.consultando = null;
        actualizarAvisoDatos();
      });
    return estado.consultando;
  }

  /** Aplica un catalogo; si el dibujado falla, vuelve al anterior. */
  function aplicarSeguro(datos) {
    var previo = estado.datos;
    try {
      aplicar(datos);
    } catch (err) {
      estado.datos = previo;
      if (previo) {
        try { aplicar(previo); } catch (err2) { estado.datos = null; }
      }
      throw err;
    }
  }

  /**
   * [AUDITORIA H06] Aviso visible cuando lo que se ve puede no estar vigente:
   * respaldo sin reglas de caja, cache vieja que no se pudo refrescar, o una
   * base cuya sincronizacion lleva horas parada.
   */
  function actualizarAvisoDatos() {
    var caja = $('aviso-datos');
    if (!caja) return;
    var d = estado.datos;
    var texto = '';
    if (d) {
      var fecha = function (ms) {
        try {
          return new Date(ms).toLocaleString('es-AR', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
        } catch (err) { return new Date(ms).toISOString(); }
      };
      if (d.reglasCaja === 'faltan') {
        texto = 'Estamos mostrando el catalogo de respaldo. Por ahora los pedidos se arman consultando por WhatsApp.';
      } else if (estado.errorConsulta && Date.now() - d.obtenidoEn > MINUTOS_CACHE * 60000) {
        texto = 'No pudimos actualizar el catalogo. Los precios son del ' + fecha(d.obtenidoEn) +
          ' y pueden haber cambiado: los confirmamos al recibir tu pedido.';
      } else if (d.sincronizadoEn && Date.now() - d.sincronizadoEn > HORAS_SINCRONIZACION_VIEJA * 3600000) {
        texto = 'Los precios se actualizaron por ultima vez el ' + fecha(d.sincronizadoEn) +
          '. Los confirmamos al recibir tu pedido.';
      }
    }
    caja.textContent = texto;
    caja.hidden = !texto;
  }

  // [AUDITORIA H06] Revalidar al recuperar la conexion y al volver a la
  // pestania despues de un rato.
  window.addEventListener('online', function () { consultarCatalogo(); });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      document.title = '¡Volvé!';
      return;
    }
    document.title = tituloNormal;
    if (!estado.datos) return;
    if (Date.now() - estado.ultimaConsulta > MINUTOS_CACHE * 60000) consultarCatalogo();
  });

  /** @param {Catalogo} datos */
  function aplicar(datos) {
    estado.datos = datos;
    // El servidor ya manda los productos ordenados por lo mas pedido. Se guarda
    // esa posicion para poder volver a ese orden sin conocer el numero, que a
    // proposito no viaja al navegador.
    datos.productos.forEach(function (p, i) { p.posicion = i; });
    marcarMasVendidos(datos.productos);
    aplicarConfig(datos.config);
    var categoriasActivas = new Set(datos.productos.map(p => p.categoria).filter(Boolean));
    var categorias = [...new Set([...datos.categorias, ...categoriasActivas])].filter(c => categoriasActivas.has(c));
    llenarCategorias(categorias);
    llenarAccesos(categorias, datos.productos);
    llenarMarcas(datos.marcas);
    dibujar();
    dibujarDestacados();
    dibujarPedido();   // el pedido guardado se resuelve contra el catalogo nuevo
    abrirDesdeUrl();
  }

  // -------------------------------------------------------------------------
  // Marca y textos del negocio
  // -------------------------------------------------------------------------

  function aplicarConfig(config) {
    var nombre = config.negocio_nombre || 'Catalogo';

    // El logo es el de la identidad de Marcial (assets/marca/logo/), fijo en
    // el HTML: no se toma de Drive ni del panel, igual que los colores.
    tituloNormal = nombre;
    if (!document.hidden) document.title = tituloNormal;

    // El titulo del banner se edita desde el panel. Si viene vacio queda el
    // que ya trae el HTML, asi el banner nunca aparece mudo.
    var titulo = $('banner-titulo');
    titulo.textContent = config.banner_titulo || 'Tu pedido, en camino';

    if ($('remito-linea')) $('remito-linea').textContent = nombre;
    $('pie-nota').textContent = config.nota_precios || '';

    // El color NO se toma de la configuracion: la identidad de marca (azul
    // marino de Marcial) esta fijada en el CSS. Dejarlo configurable invitaba
    // a romperla desde el panel sin querer.

    // El WhatsApp va en su propia pastilla (pie-whatsapp). El telefono se lista
    // aparte solo si es otro numero.
    var numero = String(config.whatsapp || '').replace(/[^0-9]/g, '');
    var contactos = [];
    if (config.telefono && String(config.telefono).replace(/[^0-9]/g, '') !== numero) {
      contactos.push({ etiqueta: config.telefono, url: 'tel:' + config.telefono.replace(/\s/g, '') });
    }
    if (config.email) contactos.push({ etiqueta: config.email, url: 'mailto:' + config.email });
    if (config.instagram) contactos.push({ etiqueta: '@' + config.instagram, url: 'https://instagram.com/' + config.instagram });


    $('pie-contacto').innerHTML = contactos.map(function (c) {
      return '<li>' + (c.url
        ? '<a href="' + escapar(c.url) + '">' + escapar(c.etiqueta) + '</a>'
        : escapar(c.etiqueta)) + '</li>';
    }).join('');



    if (config.whatsapp) $('cta-whatsapp').href = enlaceWhatsapp(null);

    // La pastilla de contacto lleva un saludo fijo, no el mensaje del pedido:
    // es para una consulta suelta, no para mandar un pedido armado.
    var enlaceContacto = numero
      ? './mensaje-demo.html#' + numero + '?text=' + encodeURIComponent('Hola me comunico desde la pagina!')
      : '';
    var lista = $('ver-lista');
    lista.hidden = !CFG.LISTA_PDF;
    if (CFG.LISTA_PDF) {
      lista.href = CFG.LISTA_PDF;
      lista.target = '_blank';
      lista.rel = 'noopener';
      $('ver-lista-txt').textContent = 'Ver lista de precios';
    }

    var pastilla = $('pie-whatsapp');
    atencion = leerAtencion(config);
    configurarInicio(config, enlaceContacto, atencion);
    pastilla.hidden = !numero;
    if (numero) {
      pastilla.href = enlaceContacto;
      $('pie-whatsapp-numero').textContent = numeroLegible(numero);
      pastilla.setAttribute('aria-label', 'Escribinos por WhatsApp al ' + numeroLegible(numero));
    }
  }

  /**
   * 5493426288271 -> +54 9 342 628-8271. Para Argentina toma la caracteristica
   * de 3 cifras (2 para el 11); otros formatos se muestran con un + adelante.
   */
  function numeroLegible(numero) {
    var m = /^549(\d{10})$/.exec(numero);
    if (!m) return '+' + numero;
    var resto = m[1];
    var area = resto.indexOf('11') === 0 ? 2 : 3;
    return '+54 9 ' + resto.slice(0, area) + ' ' + resto.slice(area, -4) + '-' + resto.slice(-4);
  }

  function enlaceWhatsapp(producto) {
    var config = (estado.datos && estado.datos.config) || {};
    if (!config.whatsapp) return '';
    var numero = String(config.whatsapp).replace(/[^0-9]/g, '');
    var texto = config.whatsapp_mensaje || 'Hola! Quiero consultar por el catalogo.';
    if (producto) {
      texto += ' ' + producto.nombre;
      if (producto.sku) texto += ' (SKU ' + producto.sku + ')';
      texto += ' - ' + urlProducto(producto);
    }
    return './mensaje-demo.html#' + numero + '?text=' + encodeURIComponent(texto);
  }

  function urlProducto(producto) {
    return location.origin + location.pathname + '#p=' + encodeURIComponent(producto.id);
  }

  // -------------------------------------------------------------------------
  // Filtros
  // -------------------------------------------------------------------------

  function mostrarCatalogo(abierto) {
    var boton = $('alternar-catalogo');
    $('catalogo-resultados').hidden = !abierto;
    boton.setAttribute('aria-expanded', String(abierto));
    boton.querySelector('span').textContent = abierto ? 'Cerrar catálogo' : 'Abrir catálogo';
  }

  $('alternar-catalogo').addEventListener('click', function () {
    mostrarCatalogo($('catalogo-resultados').hidden);
  });
  document.querySelectorAll('a[href="#catalogo-filtros"], a[href="#catalogo"]').forEach(function (enlace) {
    enlace.addEventListener('click', function () { mostrarCatalogo(true); });
  });

  /**
   * [AUDITORIA H18] Al refrescar el catalogo se rehacen los selectores, pero
   * respetando el filtro que ya estaba elegido. Antes la
   * pantalla volvia a "Todo" mientras la grilla seguia filtrando. Si lo
   * elegido ya no existe, se suelta el filtro para no dejar la grilla vacia.
   */
  function llenarCategorias(categorias) {
    if (estado.filtro.categoria && categorias.indexOf(estado.filtro.categoria) === -1) estado.filtro.categoria = '';
    $('filtro-categoria').innerHTML = '<option value="">Todas las categorías</option>' +
      categorias.map(function (c) {
        return '<option value="' + escapar(c) + '">' + escapar(c) + '</option>';
      }).join('');
    $('filtro-categoria').value = estado.filtro.categoria;
    $('filtro-categoria').hidden = categorias.length < 2;
  }

  function llenarMarcas(marcas) {
    if (estado.filtro.marca && marcas.indexOf(estado.filtro.marca) === -1) estado.filtro.marca = '';
    $('filtro-marca').innerHTML = '<option value="">Todas las marcas</option>' +
      marcas.map(function (m) {
        return '<option value="' + escapar(m) + '">' + escapar(m) + '</option>';
      }).join('');
    $('filtro-marca').value = estado.filtro.marca;
    $('filtro-marca').hidden = marcas.length < 2;
  }

  /**
   * Con la lista ya bajada, al cambiar un filtro se vuelve al principio del
   * catalogo: si no, el resultado nuevo puede quedar arriba, fuera de la vista.
   */
  function volverAlCatalogo() {
    var catalogo = $('catalogo');
    var fijo = $('filtro-categoria').closest('.rail-categoria').getBoundingClientRect().bottom;
    var destino = catalogo.getBoundingClientRect().top + window.scrollY - Math.max(0, fijo) - 8;
    if (window.scrollY > destino) {
      window.scrollTo({ top: destino, behavior: quietud.matches ? 'auto' : 'smooth' });
    }
  }

  // La busqueda forma parte del enlace: recargar, volver desde el historial o
  // compartir la URL conserva lo que se estaba viendo. No se usa pushState en
  // cada letra para no llenar el boton "atras" del navegador.
  function escribirBusquedaEnUrl(texto) {
    var url = new URL(location.href);
    if (texto) url.searchParams.set('buscar', texto);
    else url.searchParams.delete('buscar');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  }

  function leerBusquedaDeUrl() {
    var texto = new URL(location.href).searchParams.get('buscar') || '';
    estado.filtro.texto = texto;
    estado.rubro = rubroValido(new URL(location.href).searchParams.get('rubro'));
    $('buscar').value = texto;
  }

  $('filtro-categoria').addEventListener('change', function (e) {
    limpiarRubroAnterior();
    estado.filtro.categoria = e.target.value;
    dibujar();
    volverAlCatalogo();
  });

  var debounce = null;

  var fotosCategorias = {
    'quesos y lacteos': 'queso', 'fiambres y embutidos': 'salame',
    'panificados': 'pan-categoria', 'mayonesas y aderezos': 'aderezos', 'congelados': 'congelados',
  };

  function llenarAccesos(categorias, productos) {
    var primeraFoto = new Map();
    productos.forEach(function (p) {
      if (!primeraFoto.has(p.categoria) && p.imagenes.length) primeraFoto.set(p.categoria, p.imagenes[0]);
    });
    var tieneFotoLocal = c => tienePropia(fotosCategorias, normalizar(c));
    var ordenadas = categorias.filter(tieneFotoLocal).concat(categorias.filter(c => !tieneFotoLocal(c)));
    $('ver-categorias').hidden = ordenadas.length <= 5;
    $('accesos-categorias').innerHTML = ordenadas.map(function (c) {
      var clave = normalizar(c);
      var foto = '';
      if (tienePropia(fotosCategorias, clave)) {
        foto = '<img alt="" loading="lazy" src="assets/img/inicio/' + fotosCategorias[clave] + '.webp">';
      } else if (primeraFoto.has(c)) {
        var id = primeraFoto.get(c);
        foto = '<img alt="" loading="lazy" src="' + escapar(urlImagen(id)) + '" data-alterna="' + escapar(urlImagenAlterna(id)) + '">';
      }
      return '<button type="button" data-categoria="' + escapar(c) + '">' + foto + '<span>' + escapar(c) + '</span></button>';
    }).join('');
  }

  $('ver-categorias').addEventListener('click', function () {
    var abiertas = $('accesos-categorias').classList.toggle('todas');
    this.setAttribute('aria-expanded', String(abiertas));
    this.textContent = abiertas ? 'Ver menos' : 'Ver todas';
  });

  // Un enlace anterior puede traer ?rubro. Al elegir otra categoría se sale de esa selección.
  function limpiarRubroAnterior() {
    if (!estado.rubro) return;
    estado.rubro = '';
    var url = new URL(location.href);
    url.searchParams.delete('rubro');
    history.replaceState(history.state, '', url);
  }

  function mostrarSeleccion(categoria, irAlInicio) {
    clearTimeout(debounce);
    if (!irAlInicio) mostrarCatalogo(true);
    limpiarRubroAnterior();
    estado.filtro = { texto: '', categoria: categoria, marca: '' };
    $('buscar').value = '';
    $('filtro-marca').value = '';
    $('filtro-categoria').value = categoria;
    escribirBusquedaEnUrl('');
    dibujar();
    var ubicacion = irAlInicio ? 'inicio' : 'catalogo-filtros';
    $(irAlInicio ? 'banner-titulo' : 'catalogo-titulo').focus({ preventScroll: true });
    $(ubicacion).scrollIntoView({ behavior: quietud.matches ? 'instant' : 'smooth' });
  }
  document.querySelectorAll('a[href="#inicio"]').forEach(function (enlace) {
    enlace.addEventListener('click', function () {
      if (estado.datos && $('inicio').hidden) mostrarSeleccion('', true);
    });
  });
  $('ver-todo').addEventListener('click', function () { mostrarSeleccion(''); });
  $('accesos-categorias').addEventListener('click', function (e) {
    var boton = e.target.closest('[data-categoria]');
    if (boton) mostrarSeleccion(boton.dataset.categoria);
  });

  $('buscar').addEventListener('input', function (evento) {
    clearTimeout(debounce);
    var valor = evento.target.value;
    debounce = setTimeout(function () {
      estado.filtro.texto = valor;
      if (valor.trim()) mostrarCatalogo(true);
      escribirBusquedaEnUrl(valor);
      dibujar();
    }, 140);
  });

  $('filtro-marca').addEventListener('change', function (e) {
    estado.filtro.marca = e.target.value;
    dibujar();
    volverAlCatalogo();
  });

  $('orden').addEventListener('change', function (e) {
    estado.orden = e.target.value;
    dibujar();
    volverAlCatalogo();
  });

  $('limpiar-filtros').addEventListener('click', function () {
    clearTimeout(debounce);
    limpiarRubroAnterior();
    estado.filtro = { texto: '', categoria: '', marca: '' };
    $('buscar').value = '';
    $('filtro-categoria').value = '';
    $('filtro-marca').value = '';
    escribirBusquedaEnUrl('');
    dibujar();
  });

  window.addEventListener('popstate', function () {
    if (moverPaneles()) return;
    leerBusquedaDeUrl();
    if (estado.filtro.texto || estado.rubro || ['#catalogo', '#catalogo-filtros'].includes(location.hash)) mostrarCatalogo(true);
    if (estado.datos) dibujar();
  });

  $('reintentar').addEventListener('click', function () {
    $('estado-error').hidden = true;
    dibujarEsqueletos();
    iniciar();
  });

  function filtrar() {
    var productos = (estado.datos && estado.datos.productos) || [];
    var palabras = normalizar(estado.filtro.texto.trim());
    palabras = palabras ? palabras.split(/\s+/) : [];

    var lista = productos.filter(function (p) {
      if (!coincideRubro(p, estado.rubro)) return false;
      if (estado.filtro.categoria && p.categoria !== estado.filtro.categoria) return false;
      if (estado.filtro.marca && p.marca !== estado.filtro.marca) return false;
      if (!palabras.length) return true;
      // [AUDITORIA H16] heno viene normalizado de normalizarCatalogo.
      return palabras.every(function (palabra) { return coincidePalabra(p, palabra); });
    });

    if (estado.orden === 'nombre') {
      lista.sort(function (a, b) { return a.nombre.localeCompare(b.nombre, 'es'); });
    } else if (estado.orden === 'precio-asc' || estado.orden === 'precio-desc') {
      lista.sort(function (a, b) {
        var x = precioDeLinea(a), y = precioDeLinea(b);
        if (x === null || y === null) return Number(x === null) - Number(y === null);
        if (a.moneda !== b.moneda) return a.moneda.localeCompare(b.moneda);
        return estado.orden === 'precio-asc' ? x - y : y - x;
      });
    } else {
      // Lo mas vendido arriba, segun las cantidades reales de pedidos que
      // devuelve Supabase. Los destacados solo desempatan; sin stock cae al final.
      lista.sort(function (a, b) {
        if (a.sinStock !== b.sinStock) return a.sinStock ? 1 : -1;
        if (a.posicion !== b.posicion) return a.posicion - b.posicion;
        if (a.destacado !== b.destacado) return a.destacado ? -1 : 1;
        if ((b.orden || 0) !== (a.orden || 0)) return (b.orden || 0) - (a.orden || 0);
        return a.nombre.localeCompare(b.nombre, 'es');
      });
    }

    return lista;
  }

  // -------------------------------------------------------------------------
  // Grilla
  // -------------------------------------------------------------------------

  function dibujarEsqueletos() {
    var hueso = '<div class="hueso"><div class="hueso-losa"></div><div class="hueso-linea"></div></div>';
    var html = '';
    for (var i = 0; i < 12; i++) html += hueso;
    $('grilla').innerHTML = html;
  }

  function mostrarPrecios() {
    var config = (estado.datos && estado.datos.config) || {};
    return String(config.mostrar_precios || 'si').toLowerCase() !== 'no';
  }

  // -------------------------------------------------------------------------
  // Secciones y tipos
  // -------------------------------------------------------------------------

  var MAS_VENDIDOS_POR_SECCION = 3;   // cuantos llevan la senia "Destacado" en cada seccion
  var MIN_PARA_TIPOS = 10;            // una seccion con menos productos no se subdivide

  /**
   * Tipos de cada seccion. Cada regla es [nombre, patron]; gana la primera que
   * coincida con el nombre (sin acentos ni mayusculas). Lo que no coincide va a
   * "Otros". Si el producto trae su propio `tipo` desde la planilla, manda ese.
   */
  var TIPOS_POR_SECCION = (function () {
    var embutidos = [
      ['Jamón crudo', /jamon crudo|serrano/],
      ['Cortes frescos', /fresca|matambrito|solomillo|carre\b|pechito|^vacio\b|churrasquito|medallon|milanesa/],
      ['Jamón Cocido y Fiambre Cocido', /jamon|paleta|fiambre|pulpa/],
      ['Panceta', /panceta/],
      ['Lomo y bondiola', /lomo|bondiola|porchetta/],
      ['Chorizos, salchichas y morcillas', /chorizo|salchicha|morcilla|crespon|frankfurt/],
      ['Salames y secos', /sala[mn]|sopresatta|spianatta|cantimpalo|milancito|longaniza|pepperoni|queso de cerdo/],
      ['Mortadela', /mortadela/]
    ];
    return {
      'Quesos y Lacteos': [
        ['Manteca', /manteca/],
        ['Dulce de leche', /dulce de leche/],
        ['Cremas y untables', /crema de leche|^crema\b|queso crem|queso untable/],
        ['Yogures', /yogur/],
        ['Cheddar y salsas', /cheddar|pasta azul|pouch pasta/],
        ['Mozzarella', /mozzarella/],
        ['Quesos duros y rallados', /sardo|reggianito|romano|romanito|parmesano|provolone|pepato|rallad/],
        ['Quesos blandos y semiduros', /cremoso|cuartirolo|salut|tybo|danbo|holanda|gouda|fynbo|criollo|barra|magro|gruyerito|pategras|brie|camembert|azul|provoleta|ricota|queso/]
      ],
      'Fiambres y Embutidos': embutidos,
      'Cortes de Cerdo y Elaborados': embutidos,
      'Mayonesas y Aderezos': [
        ['Sachets individuales', /individual/],
        ['Mayonesas', /mayonesa/],
        ['Salsas y aderezos', /./]
      ],
      'Dulce de Leche': [
        ['Repostero', /repostero/],
        ['Heladero', /heladero/],
        ['Familiar', /./]
      ]
    };
  })();

  /** Aviso de la ficha segun las reglas OBSERVACIONES de config.js ('' si no hay). */
  function observacionDe(p) {
    var nombre = normalizar(p.nombre);
    var reglas = CFG.OBSERVACIONES || [];
    for (var i = 0; i < reglas.length; i++) {
      var r = reglas[i];
      var esta = (r.contiene || []).every(function (t) { return nombre.indexOf(normalizar(t)) > -1; });
      var excluido = (r.excluye || []).some(function (t) { return nombre.indexOf(normalizar(t)) > -1; });
      if (esta && !excluido) return r.texto || '';
    }
    return '';
  }

  /** Si el producto admite el servicio de feteado (regla FETEADO de config.js). */
  function admiteFeteado(p) {
    var r = CFG.FETEADO;
    if (!r || !(r.recargo > 0) || !p) return false;
    var nombre = normalizar(p.nombre);
    return (r.contiene || []).every(function (t) { return nombre.indexOf(normalizar(t)) > -1; }) &&
      !(r.excluye || []).some(function (t) { return nombre.indexOf(normalizar(t)) > -1; });
  }
  function porcentajeFeteado() { return Math.round(CFG.FETEADO.recargo * 100); }
  function textoRecargo() { return '+' + porcentajeFeteado() + '%'; }

  function tipoDe(p) {
    if (p.tipo) return p.tipo;
    var reglas = TIPOS_POR_SECCION[p.categoria];
    if (!reglas) return '';
    var nombre = normalizar(p.nombre);
    for (var i = 0; i < reglas.length; i++) {
      if (reglas[i][1].test(nombre)) return reglas[i][0];
    }
    return 'Otros';
  }

  /** Los primeros de cada seccion, segun lo mas pedido, llevan la senia Destacado. */
  function marcarMasVendidos(productos) {
    var cuenta = {};
    productos.slice().sort(function (a, b) { return a.posicion - b.posicion; }).forEach(function (p) {
      p.masVendido = false;
      if (p.sinStock) return;
      var k = p.categoria || '';
      cuenta[k] = (cuenta[k] || 0) + 1;
      if (cuenta[k] <= MAS_VENDIDOS_POR_SECCION) p.masVendido = true;
    });
  }

  /** El orden de las secciones es el de la lista de categorias. */
  function ordenSecciones(lista) {
    var orden = ((estado.datos && estado.datos.categorias) || []).map(function (c) {
      return typeof c === 'string' ? c : (c && (c.nombre || c.id)) || '';
    });
    var vistas = [];
    lista.forEach(function (p) {
      var k = p.categoria || '';
      if (vistas.indexOf(k) === -1) vistas.push(k);
    });
    return vistas.sort(function (a, b) {
      var ia = orden.indexOf(a), ib = orden.indexOf(b);
      return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
    });
  }

  function masVendidoPrimero(a, b) {
    if (a.sinStock !== b.sinStock) return a.sinStock ? 1 : -1;
    return a.posicion - b.posicion;
  }

  /**
   * Arma la grilla con titulos: una seccion por categoria y, dentro de las
   * grandes, un bloque por tipo. Con "Mas pedidos" los tipos van ordenados por
   * su producto mas vendido y, dentro de cada uno, lo mas vendido arriba. Con
   * otro orden (A-Z, precio) se respeta ese orden: dentro de cada tipo, y los
   * tipos segun su primer producto en ese orden.
   */
  function htmlAgrupado(lista) {
    var html = '';
    ordenSecciones(lista).forEach(function (cat) {
      var deSeccion = lista.filter(function (p) { return (p.categoria || '') === cat; });
      if (!deSeccion.length) return;
      if (cat) {
        html += '<h2 class="seccion-tit">' + escapar(cat) +
          '<span class="seccion-cuenta">' + deSeccion.length + '</span></h2>';
      }

      var tipos = [];
      var porTipo = {};
      deSeccion.forEach(function (p) {
        var t = tipoDe(p);
        if (!porTipo[t]) { porTipo[t] = []; tipos.push(t); }
        porTipo[t].push(p);
      });

      var porVentas = estado.orden === 'destacados';
      var subdividir = deSeccion.length >= MIN_PARA_TIPOS && tipos.length > 1 && tipos[0] !== '';
      if (!subdividir) {
        html += (porVentas ? deSeccion.slice().sort(masVendidoPrimero) : deSeccion).map(pieza).join('');
        return;
      }

      if (porVentas) tipos.forEach(function (t) { porTipo[t].sort(masVendidoPrimero); });
      var ordenInicial = tipos.slice();
      tipos.sort(function (a, b) {
        if (a === 'Otros') return 1;
        if (b === 'Otros') return -1;
        // Con otro orden, "tipos" ya viene segun el primer producto de cada uno.
        return porVentas ? masVendidoPrimero(porTipo[a][0], porTipo[b][0]) : ordenInicial.indexOf(a) - ordenInicial.indexOf(b);
      });
      tipos.forEach(function (t) {
        html += '<h3 class="tipo-tit">' + escapar(t) +
          '<span class="seccion-cuenta">' + porTipo[t].length + '</span></h3>';
        html += porTipo[t].map(pieza).join('');
      });
    });
    return html;
  }

  function dibujar() {
    var hayFiltros = !!(estado.rubro || estado.filtro.categoria || estado.filtro.marca || estado.filtro.texto.trim());
    $('catalogo-destacados').hidden = hayFiltros;
    $('inicio').hidden = hayFiltros;
    $('como-comprar').hidden = hayFiltros;
    $('categorias-fotos').hidden = hayFiltros || !$('accesos-categorias').childElementCount;
    $('catalogo-titulo').textContent = estado.rubro || (hayFiltros ? 'Resultados del catálogo' : 'Catálogo completo');
    $('ver-todo').hidden = !hayFiltros;
    estado.visibles = filtrar();
    $('estado-vacio').hidden = estado.visibles.length > 0;

    // Sin buscar, se muestra por secciones y tipos con cualquier orden. Con una
    // busqueda, una lista corrida.
    var agrupar = !estado.filtro.texto.trim();
    $('grilla').classList.toggle('con-secciones', agrupar);
    $('grilla').innerHTML = agrupar
      ? htmlAgrupado(estado.visibles)
      : estado.visibles.map(pieza).join('');
  }

  // -------------------------------------------------------------------------
  // Destacados
  // -------------------------------------------------------------------------

  var CUANTOS_DESTACADOS = 10;

  function recomendados(disponibles) {
    var config = (estado.datos && estado.datos.config) || {};
    var ids = [];
    var configurados = config.destacados_catalogo || CFG.DESTACADOS_CATALOGO || '[]';
    if (Array.isArray(configurados)) ids = configurados;
    else try { ids = JSON.parse(configurados); } catch (err) { ids = []; }
    if (!Array.isArray(ids) || !ids.length) return [];

    var porId = Object.create(null);
    disponibles.forEach(function (p) { porId[p.id] = p; });
    var usados = Object.create(null);
    var elegidos = ids.map(function (id) {
      var producto = porId[String(id)];
      if (!producto || usados[producto.id]) return null;
      usados[producto.id] = true;
      return producto;
    }).filter(Boolean);

    return elegidos;
  }

  /** Selección general para la entrada al catálogo. */
  function dibujarDestacados() {
    var seccion = $('destacados');
    if (!seccion) return;

    var todos = (estado.datos && estado.datos.productos) || [];
    var disponibles = todos.filter(function (p) { return !p.sinStock; });
    var conRanking = estado.datos.fuente === 'supabase';
    var seleccion = conRanking ? [] : recomendados(disponibles);
    var lista = (seleccion.length ? seleccion : disponibles).slice(0, CUANTOS_DESTACADOS);
    $('destacados-titulo').textContent = conRanking ? 'Los más pedidos del catálogo' : 'Productos del catálogo';
    seccion.hidden = !lista.length;
    if (seccion.hidden) return;

    function tarjeta(p) {
      var foto = p.imagenes && p.imagenes.length
        ? '<img src="' + urlImagen(p.imagenes[0]) + '" alt="' + escapar(p.nombre) +
          '" loading="lazy" data-alterna="' + urlImagenAlterna(p.imagenes[0]) + '">'
        : '';
      var precio = precioParaCompra(p);

      return '' +
        '<article class="dest" data-id="' + escapar(p.id) + '">' +
          '<div class="dest-foto' + (foto ? '' : ' sin-foto') + '">' + foto + '</div>' +
          (pedidosActivos() ? '<div class="dest-sumar">' + mando(p) + '</div>' : '') +
          '<div class="dest-cuerpo">' +
            '<button class="dest-nom" type="button">' + escapar(p.nombre) + '</button>' +
            (precio ? '<div class="dest-precio">' + precio.principal + '<span class="precio-unidad-etiqueta">por ' + precio.unidad + '</span>' +
              (precio.detalle ? '<span class="precio-aclaracion">' + precio.detalle + '</span>' : '') + '</div>' : '') +
          '</div>' +
        '</article>';
    }

    $('destacados-pista').innerHTML = lista.map(tarjeta).join('');
  }

  /** Abrir la ficha o sumar al pedido desde el carrusel. */
  $('destacados-pista').addEventListener('click', function (evento) {
    var tarjeta = evento.target.closest('.dest');
    if (!tarjeta) return;
    var id = tarjeta.dataset.id;

    var control = evento.target.closest('[data-accion]');
    if (control) {
      if (control.dataset.accion === 'sumar') cambiarCantidad(id, 1);
      if (control.dataset.accion === 'restar') cambiarCantidad(id, -1);
      return;
    }
    abrirFicha(id);
  });

  $('destacados-pista').addEventListener('change', function (evento) {
    var campo = evento.target.closest('[data-accion="fijar"]');
    if (!campo) return;
    fijarCantidad(campo.closest('.dest').dataset.id, campo.value);
  });

  // Una sola recuperación para cualquier foto del catálogo, incluido el pedido.
  document.addEventListener('error', function (evento) {
    var img = evento.target;
    if (img.tagName !== 'IMG' || !img.dataset.alterna) return;
    img.src = img.dataset.alterna;
    delete img.dataset.alterna;
  }, true);

  /**
   * Una pieza del catalogo. A proposito muestra solo foto, nombre y precio:
   * el resto de los datos vive en la ficha.
   */

  function precioParaCompra(p) {
    if (!mostrarPrecios() || p.precio === null || p.precio === undefined || p.precio === '') return null;
    var unidad = unidadDe(p, 1);
    var principal = formatearPrecio(precioDeLinea(p), p.moneda);
    var detalle = '';
    if (soloPorCaja(p)) {
      detalle = 'Se pide por caja de ' + contenidoCaja(p) + ' · ' + formatearPrecio(p.precio, p.moneda) +
        (p.unidadPrecio === 'kg' ? ' por kg' : ' por unidad');
    } else if (seCuentaPorCaja(p) && p.unidadesCaja > 1) {
      detalle = 'Caja de ' + p.unidadesCaja + ' · ' + formatearPrecio(p.precio / p.unidadesCaja, p.moneda) + ' por unidad';
    } else if (p.unidadPrecio === 'unidad' && p.unidadesCaja > 1) {
      detalle = 'Caja de ' + p.unidadesCaja + ': ' + formatearPrecio(p.precio * p.unidadesCaja, p.moneda);
    }
    return { principal: escapar(principal), unidad: escapar(unidad), detalle: escapar(detalle) };
  }

  function pieza(p) {
    var senias = '';
    if (p.destacado || p.masVendido) senias += '<span class="senia senia-destacado">Destacado</span>';
    if (p.nuevo) senias += '<span class="senia senia-nuevo">Nuevo</span>';
    if (p.sinStock) senias += '<span class="senia senia-sin-stock">Sin stock</span>';

    var foto = p.imagenes && p.imagenes.length
      ? '<img src="' + urlImagen(p.imagenes[0]) + '" alt="' + escapar(p.nombre) +
        '" loading="lazy" data-alterna="' + urlImagenAlterna(p.imagenes[0]) + '">'
      : '';

    var precio = precioParaCompra(p);

    var meta = [];
    if (p.marca) meta.push(escapar(p.marca));
    else if (p.categoria) meta.push(escapar(p.categoria));
    if (p.presentacion) meta.push(escapar(p.presentacion));

    // El producto se apoya sobre el fondo de la pagina y el texto va debajo.
    // Antes el nombre iba encima de la foto, en un degrade: eso pedia que la
    // foto fuera un rectangulo con fondo. Con PNG recortados no hay
    // rectangulo sobre el que poner el degrade.
    return '' +
      '<article class="pieza" data-id="' + escapar(p.id) + '">' +
        '<div class="pieza-losa' + (foto ? '' : ' sin-foto') + '">' +
          foto +
          (senias ? '<div class="senias pieza-senias">' + senias + '</div>' : '') +
        '</div>' +
        '<div class="pieza-cuerpo">' +
          '<button class="pieza-nombre" type="button">' + escapar(p.nombre) + '</button>' +
          '<div class="pieza-meta">' + (meta.length ? meta.join(' &middot; ') : '') + '</div>' +
        '</div>' +
        // Precio y boton en la misma fila: el ojo baja una sola vez
        '<div class="pieza-pie">' +
          '<div class="pieza-precios">' +
            (precio ? '<span class="pieza-precio">' + precio.principal + '</span>' +
              '<span class="pieza-unit"><span class="precio-unidad-etiqueta">por ' + precio.unidad + '</span>' +
              (precio.detalle ? '<span class="precio-aclaracion">' + precio.detalle + '</span>' : '') + '</span>' : '') +
          '</div>' +
          (pedidosActivos() ? '<div class="pieza-mando">' + mando(p) + '</div>' : '') +
        '</div>' +
      '</article>';
  }

  /** Boton "+" o, si el producto ya esta en el pedido, el contador. */
  function mando(p) {
    if (p.sinStock) {
      return '<button class="mas" type="button" disabled aria-label="Sin stock">' + svgMas() + '</button>';
    }
    var cantidad = estado.pedido[p.id] || 0;
    if (!cantidad) {
      return '<button class="mas" type="button" data-accion="sumar" aria-label="Sumar ' +
        escapar(p.nombre) + ' al pedido">' + svgMas() + '</button>';
    }
    return '' +
      '<div class="pieza-paso paso">' +
        '<button class="paso-btn" type="button" data-accion="restar" aria-label="Quitar uno">' + svgMenos() + '</button>' +
        '<input class="paso-valor" type="text" inputmode="numeric" value="' + cantidad +
          '" data-accion="fijar" aria-label="Cantidad de ' + escapar(p.nombre) + '">' +
        '<button class="paso-btn" type="button" data-accion="sumar" aria-label="Sumar uno">' + svgMas() + '</button>' +
      '</div>';
  }

  function svgMas() {
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
  }
  function svgMenos() {
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg>';
  }

  /** Redibuja solo el mando de una pieza, sin rehacer la grilla. */
  function refrescarPieza(id) {
    var producto = buscarProducto(id);
    if (!producto || !pedidosActivos()) return;

    // El carrusel dibuja la lista dos veces, asi que un producto puede tener
    // hasta tres mandos en pantalla y los tres tienen que contar lo mismo.
    var cual = '[data-id="' + idSeguro(id) + '"]';
    var cajas = [$('grilla').querySelector('.pieza' + cual + ' .pieza-mando')];
    Array.prototype.push.apply(cajas,
      $('destacados-pista').querySelectorAll('.dest' + cual + ' .dest-sumar'));

    cajas.forEach(function (caja) {
      if (!caja) return;
      var viejo = caja.querySelector('.mas, .pieza-paso');
      if (viejo) viejo.remove();
      caja.insertAdjacentHTML('beforeend', mando(producto));
    });
  }

  ['mouseover', 'touchstart'].forEach(function (tipo) {
    $('grilla').addEventListener(tipo, function (evento) {
      var piezaEl = evento.target.closest && evento.target.closest('.pieza');
      if (piezaEl) precargarProducto(piezaEl.dataset.id);
    }, { passive: true });
  });

  $('grilla').addEventListener('click', function (evento) {
    var piezaEl = evento.target.closest('.pieza');
    if (!piezaEl) return;
    var id = piezaEl.dataset.id;

    var control = evento.target.closest('[data-accion]');
    if (control) {
      if (control.dataset.accion === 'sumar') cambiarCantidad(id, 1);
      if (control.dataset.accion === 'restar') cambiarCantidad(id, -1);
      return;
    }
    if (evento.target.closest('.mas')) return;   // deshabilitado por sin stock
    abrirFicha(id);
  });

  $('grilla').addEventListener('change', function (evento) {
    var campo = evento.target.closest('[data-accion="fijar"]');
    if (!campo) return;
    var piezaEl = campo.closest('.pieza');
    if (piezaEl) fijarCantidad(piezaEl.dataset.id, campo.value);
  });

  // -------------------------------------------------------------------------
  // Movimiento: arrastre de las tiras
  // -------------------------------------------------------------------------

  var quietud = window.matchMedia('(prefers-reduced-motion: reduce)');

  /**
   * Deja correr una tira horizontal arrastrandola con el mouse. En el telefono
   * ya se arrastra con el dedo, pero en la computadora no hay dedo y la barra
   * de scroll esta oculta a proposito: sin esto no habia forma de mover ni los
   * destacados ni los filtros.
   *
   * conRueda ademas convierte la rueda vertical en desplazamiento horizontal,
   * pero solo mientras a la tira le quede recorrido: pasado el final el evento
   * sigue de largo y la pagina scrollea como siempre, para no dejar al usuario
   * trabado sobre la tira.
   */
  function arrastrable(el, conRueda) {
    if (!el) return;
    el.classList.add('arrastrable');

    var activo = false, desdeX = 0, desdeScroll = 0, corrio = 0, snapPrevio = '';
    var terminoEn = 0;

    el.addEventListener('pointerdown', function (evento) {
      if (evento.pointerType !== 'mouse' || evento.button !== 0) return;
      if (evento.target.closest('input, select, textarea')) return;
      activo = true; corrio = 0;
      desdeX = evento.clientX; desdeScroll = el.scrollLeft;
      // El snap obligatorio pelea con el arrastre: cada asignacion de
      // scrollLeft la volveria a alinear. Se apaga mientras dura y vuelve al
      // soltar, asi el carrusel se acomoda solo al final.
      snapPrevio = el.style.scrollSnapType;
      el.style.scrollSnapType = 'none';
      el.dispatchEvent(new CustomEvent('arrastre:inicio'));
    });

    function mover(evento) {
      if (!activo) return;
      var delta = evento.clientX - desdeX;
      corrio = Math.max(corrio, Math.abs(delta));
      if (corrio <= 3) return;                    // todavia puede ser un clic
      el.classList.add('agarrando');
      el.scrollLeft = desdeScroll - delta;
      evento.preventDefault();
    }

    function soltar() {
      if (!activo) return;
      activo = false;
      el.classList.remove('agarrando');
      el.style.scrollSnapType = snapPrevio;
      if (corrio > 3) terminoEn = Date.now();
      el.dispatchEvent(new CustomEvent('arrastre:fin'));
    }

    window.addEventListener('pointermove', mover);
    window.addEventListener('pointerup', soltar);
    window.addEventListener('pointercancel', soltar);

    // Soltar despues de arrastrar dispara un clic sobre la tarjeta que quedo
    // bajo el puntero. Se lo traga por ventana de tiempo y no por un listener
    // de una sola vez, que si el clic no llegaba se comia el siguiente.
    el.addEventListener('click', function (evento) {
      if (Date.now() - terminoEn > 250) return;
      evento.stopImmediatePropagation();
      evento.preventDefault();
    }, true);

    if (!conRueda) return;
    el.addEventListener('wheel', function (evento) {
      if (Math.abs(evento.deltaY) <= Math.abs(evento.deltaX)) return;   // trackpad horizontal: nativo
      var tope = el.scrollWidth - el.clientWidth;
      if (tope <= 0) return;
      if (evento.deltaY < 0 && el.scrollLeft <= 0) return;
      if (evento.deltaY > 0 && el.scrollLeft >= tope - 1) return;
      evento.preventDefault();
      el.scrollLeft += evento.deltaY;
    }, { passive: false });
  }

  var scrollTimer = null;
  window.addEventListener('scroll', function () {
    if (scrollTimer) return;
    scrollTimer = setTimeout(function () {
      document.body.classList.toggle('scrolleado', window.scrollY > 8);
      scrollTimer = null;
    }, 120);
  }, { passive: true });

  // -------------------------------------------------------------------------
  // Ficha de producto
  // -------------------------------------------------------------------------

  var ficha = $('ficha');

  function buscarProducto(id) {
    var productos = (estado.datos && estado.datos.productos) || [];
    for (var i = 0; i < productos.length; i++) {
      if (productos[i].id === id) return productos[i];
    }
    return null;
  }

  function abrirFicha(id) {
    var p = buscarProducto(id);
    if (!p) return;
    estado.fichaActual = p;

    var senias = '';
    if (p.destacado) senias += '<span class="senia senia-destacado">Destacado</span>';
    if (p.nuevo) senias += '<span class="senia senia-nuevo">Nuevo</span>';
    if (p.sinStock) senias += '<span class="senia senia-sin-stock">Sin stock</span>';
    $('ficha-etiquetas').innerHTML = senias;

    $('ficha-nombre').textContent = p.nombre;
    $('ficha-descripcion').textContent = p.descripcion || '';
    var obs = observacionDe(p);
    $('ficha-obs').textContent = obs;
    $('ficha-obs').hidden = !obs;

    var sub = [];
    if (p.categoria) sub.push(p.categoria);
    if (p.marca) sub.push(p.marca);
    $('ficha-sub').textContent = sub.join(' / ');

    var precio = precioParaCompra(p);
    $('ficha-precio').innerHTML = precio
      ? precio.principal + '<span class="precio-unidad-etiqueta">por ' + precio.unidad + '</span>' +
        (precio.detalle ? '<small>' + precio.detalle + '</small>' : '')
      : '';

    var specs = [];
    if (p.presentacion) specs.push(['Presentacion', p.presentacion]);
    if (p.unidadesCaja) specs.push(['Por caja', String(p.unidadesCaja)]);
    $('ficha-specs').innerHTML = specs.map(function (par) {
      return '<dt>' + escapar(par[0]) + '</dt><dd>' + escapar(par[1]) + '</dd>';
    }).join('');

    dibujarGaleria(p);

    var wa = $('ficha-whatsapp');
    var enlace = enlaceWhatsapp(p);
    wa.hidden = !enlace || pedidosActivos();
    if (enlace) wa.href = enlace;

    sincronizarFicha(p.id);

    mostrarSuave($('ficha-velo'));
    mostrarSuave(ficha);
    document.body.style.overflow = 'hidden';
    $('ficha-cerrar').focus();
    sincronizarHistorial();
  }

  /**
   * Pone el bloque de sumar en linea con el pedido. Si el producto todavia no
   * esta, el contador arranca en 1 y sirve para elegir cuanto sumar. Si ya
   * esta, refleja y edita la cantidad real.
   */
  function sincronizarFicha(id) {
    if (!estado.fichaActual || estado.fichaActual.id !== id) return;
    var p = estado.fichaActual;
    var caja = $('ficha-sumar');
    var sePuede = pedidosActivos() && !p.sinStock;

    caja.hidden = !sePuede;
    if (!sePuede) return;

    var enPedido = estado.pedido[p.id] || 0;
    $('ficha-feteado-caja').hidden = !admiteFeteado(p);
    if (admiteFeteado(p)) {
      var casilla = $('ficha-feteado');
      $('ficha-feteado-extra').textContent = '(' + textoRecargo() + ' por kg)';
      // Al abrir otro producto la casilla arranca como esta en el pedido (o sin marcar).
      if (enPedido || casilla.dataset.id !== p.id) casilla.checked = !!estado.feteado[p.id];
      casilla.dataset.id = p.id;
    }
    $('ficha-cantidad').value = enPedido || 1;
    $('ficha-agregar').textContent = enPedido ? 'Ver el pedido' : 'Sumar al pedido';
    $('ficha-agregar').dataset.modo = enPedido ? 'ver' : 'sumar';
  }

  $('ficha-sumar').addEventListener('click', function (evento) {
    var boton = evento.target.closest('[data-delta]');
    if (!boton || !estado.fichaActual) return;
    var p = estado.fichaActual;
    var delta = Number(boton.dataset.delta);

    if (estado.pedido[p.id]) {
      cambiarCantidad(p.id, delta);        // ya esta en el pedido: se edita en vivo
    } else {
      var campo = $('ficha-cantidad');
      campo.value = Math.min(Math.max((parseInt(campo.value, 10) || 1) + delta, 1), MAX_CANTIDAD);
    }
  });

  $('ficha-cantidad').addEventListener('change', function () {
    var p = estado.fichaActual;
    if (!p) return;
    if (estado.pedido[p.id]) fijarCantidad(p.id, this.value);
    else this.value = Math.min(Math.max(parseInt(this.value, 10) || 1, 1), MAX_CANTIDAD);
  });

  $('ficha-agregar').addEventListener('click', function () {
    var p = estado.fichaActual;
    if (!p) return;
    if (this.dataset.modo === 'ver') { cerrarFicha(); abrirPedido(); return; }
    if (admiteFeteado(p) && $('ficha-feteado').checked) estado.feteado[p.id] = true;
    fijarCantidad(p.id, parseInt($('ficha-cantidad').value, 10) || 1);
  });

  $('ficha-feteado').addEventListener('change', function () {
    var p = estado.fichaActual;
    if (p && estado.pedido[p.id]) fijarFeteado(p.id, this.checked);   // si todavia no esta, se aplica al sumarlo
  });

  /**
   * Las fotos vienen de Drive y tardan. Para que no se note:
   *  - se muestra enseguida la miniatura que ya estaba bajada (la de la grilla
   *    o la de la tira), desenfocada, y cuando llega la grande se cambia;
   *  - las grandes de todo el producto se bajan en segundo plano apenas se abre
   *    la ficha (y un poco antes, cuando el mouse pasa por encima), asi pasar de
   *    una foto a otra ya no espera la red.
   */
  var fotosListas = {};
  var fotosEnCurso = {};

  /**
   * [AUDITORIA H17] Si la foto ya estaba bajada devuelve la URL que de verdad
   * funciono (antes devolvia siempre la de Drive aunque hubiera andado la
   * alternativa), y si se esta bajando reutiliza esa misma promesa.
   */
  function bajarFoto(fileId) {
    var alta = urlImagen(fileId);
    if (fotosListas[alta]) return Promise.resolve(fotosListas[alta]);
    if (fotosEnCurso[alta]) return fotosEnCurso[alta];
    function cargar(url) {
      return new Promise(function (listo, falla) {
        var i = new Image();
        i.decoding = 'async';
        i.onload = function () { listo(url); };
        i.onerror = falla;
        i.src = url;
      });
    }
    fotosEnCurso[alta] = cargar(alta).catch(function () {
      var alterna = urlImagenAlterna(fileId);
      if (!alterna) throw new Error('No se pudo cargar la imagen original.');
      return cargar(alterna);
    }).then(function (url) {
      fotosListas[alta] = url;
      delete fotosEnCurso[alta];
      return url;
    }, function (err) {
      delete fotosEnCurso[alta];
      throw err;
    });
    return fotosEnCurso[alta];
  }

  function precargarProducto(id) {
    var p = buscarProducto(id);
    if (!p || !p.imagenes || !p.imagenes.length) return;
    bajarFoto(p.imagenes[0]).catch(function () {});
  }

  function dibujarGaleria(p) {
    var imagenes = p.imagenes || [];
    var img = $('ficha-img');
    var marco = $('ficha-marco');

    if (!imagenes.length) {
      img.removeAttribute('src');
      img.alt = '';
      img.hidden = true;
      marco.classList.add('sin-foto');
      $('ficha-tiras').innerHTML = '';
      return;
    }

    img.hidden = false;
    marco.classList.remove('sin-foto');
    mostrarFoto(imagenes[0], p.nombre);

    $('ficha-tiras').innerHTML = imagenes.length > 1
      ? imagenes.map(function (id, i) {
          return '<button class="ficha-tira' + (i === 0 ? ' viva' : '') + '" type="button" data-foto="' +
            escapar(id) + '"><img src="' + urlImagen(id) + '" data-alterna="' + urlImagenAlterna(id) + '" alt=""></button>';
        }).join('')
      : '';

    // El resto de las fotos, de a una y despues de la primera
    var resto = imagenes.slice(1);
    var token = estado.fotoToken;
    (function siguiente() {
      if (!resto.length || token !== estado.fotoToken) return;
      bajarFoto(resto.shift()).then(siguiente, siguiente);
    })();
  }

  function mostrarFoto(fileId, nombre) {
    var img = $('ficha-img');
    var token = ++estado.fotoToken;
    var alta = urlImagen(fileId);
    img.alt = nombre || '';

    if (fotosListas[alta]) {               // ya bajada: aparece al instante
      img.classList.remove('cargando');
      img.src = fotosListas[alta];
      return;
    }

    img.classList.add('cargando');
    img.src = alta;
    bajarFoto(fileId).then(function (url) {
      if (token !== estado.fotoToken) return;   // ya se paso a otra foto
      img.src = url;
      img.classList.remove('cargando');
    }, function () {
      if (token === estado.fotoToken) img.classList.remove('cargando');
    });
  }

  $('ficha-tiras').addEventListener('click', function (evento) {
    var tira = evento.target.closest('.ficha-tira');
    if (!tira) return;
    Array.prototype.forEach.call($('ficha-tiras').querySelectorAll('.ficha-tira'), function (t) {
      t.classList.toggle('viva', t === tira);
    });
    mostrarFoto(tira.dataset.foto, estado.fichaActual ? estado.fichaActual.nombre : '');
  });

  function cerrarFicha() {
    estado.fotoToken++;   // corta la bajada de fotos en segundo plano
    var salida = window.matchMedia('(max-width: 620px)').matches ? 320 : 240;
    ocultarSuave(ficha, salida);
    ocultarSuave($('ficha-velo'), salida);
    estado.fichaActual = null;
    if (!estado.pedidoAbierto) document.body.style.overflow = '';
    setTimeout(sincronizarHistorial, 0);
  }

  /**
   * En el celular la ficha es una hoja que sube desde abajo: se cierra
   * arrastrandola hacia abajo cuando esta arriba del todo. Si se suelta antes
   * de pasar el umbral, vuelve a su lugar.
   */
  (function () {
    var inicioY = null, delta = 0, t0 = 0;
    function movil() { return window.matchMedia('(max-width: 620px)').matches; }

    ficha.addEventListener('touchstart', function (e) {
      if (!movil() || ficha.scrollTop > 0 || e.touches.length !== 1) { inicioY = null; return; }
      inicioY = e.touches[0].clientY; delta = 0; t0 = Date.now();
    }, { passive: true });

    ficha.addEventListener('touchmove', function (e) {
      if (inicioY === null) return;
      delta = e.touches[0].clientY - inicioY;
      if (delta <= 0) { delta = 0; ficha.style.transform = ''; ficha.style.transition = ''; return; }
      ficha.style.transition = 'none';
      ficha.style.transform = 'translateY(' + delta + 'px)';
    }, { passive: true });

    ficha.addEventListener('touchend', function () {
      if (inicioY === null) return;
      var rapido = delta > 50 && (Date.now() - t0) < 250;
      inicioY = null;
      ficha.style.transition = '';
      if (delta > 120 || rapido) {
        ficha.style.transform = '';
        cerrarFicha();
      } else {
        ficha.style.transform = '';
      }
      delta = 0;
    });
  })();

  $('ficha-cerrar').addEventListener('click', cerrarFicha);
  $('ficha-velo').addEventListener('click', cerrarFicha);

  /**
   * Boton "atras" del celular: cada panel abierto (ficha, pedido) ocupa una
   * entrada del historial, asi "atras" lo cierra en vez de salir del sitio.
   * Cerrarlo con la X devuelve esa entrada. Las aperturas se anotan enseguida
   * y los cierres al terminar el turno, para que pasar de la ficha al pedido
   * use la misma entrada.
   */
  var retrocediendo = 0;

  function panelesAbiertos() {
    return (estado.fichaActual ? 1 : 0) + (estado.pedidoAbierto ? 1 : 0);
  }

  function panelesEnHistorial() {
    return (history.state && history.state.paneles) || 0;
  }

  function sincronizarHistorial() {
    if (retrocediendo) return;   // al llegar el popstate se vuelve a llamar
    var abiertos = panelesAbiertos();
    var anotados = panelesEnHistorial();
    var esFicha = location.hash.indexOf('#p=') === 0;
    var sinFicha = location.pathname + location.search + (esFicha ? '' : location.hash);

    if (abiertos < anotados) {
      // El plazo cubre al navegador que no avise; sin el no se anotaria nada mas.
      retrocediendo = setTimeout(function () { retrocediendo = 0; }, 1000);
      history.go(abiertos - anotados);
      return;
    }
    if (abiertos > anotados) {
      // Un enlace directo a un producto (#p=) deja el catalogo detras.
      if (!anotados && esFicha) history.replaceState(history.state, '', sinFicha);
      // Al volver no hay que mover la pagina: puede haber ido a otra parte.
      history.scrollRestoration = 'manual';
      history.pushState({ paneles: abiertos }, '');
    }
    var destino = estado.fichaActual ? '#p=' + estado.fichaActual.id : sinFicha;
    if (estado.fichaActual ? location.hash !== destino : esFicha) history.replaceState(history.state, '', destino);
  }

  /** Atiende "atras" y "adelante" cuando son por un panel. */
  function moverPaneles() {
    var anotados = panelesEnHistorial();
    if (!anotados) history.scrollRestoration = 'auto';
    if (retrocediendo) {
      clearTimeout(retrocediendo);
      retrocediendo = 0;
      sincronizarHistorial();
      return true;
    }
    if (panelesAbiertos() > anotados) {
      if (estado.pedidoAbierto) cerrarPedido();
      if (panelesAbiertos() > anotados) cerrarFicha();
      return true;
    }
    if (panelesAbiertos() < anotados) {
      // "Adelante" hacia una ficha la reabre el hashchange que sigue.
      if (location.hash.indexOf('#p=') !== 0 && estado.datos) abrirPedido();
      return true;
    }
    return false;
  }

  function abrirDesdeUrl() {
    var m = /^#p=(.+)$/.exec(location.hash);
    if (m) abrirFicha(decodeURIComponent(m[1]));
  }

  window.addEventListener('hashchange', function () {
    if (location.hash.indexOf('#p=') === 0) abrirDesdeUrl();
    else if (estado.fichaActual) cerrarFicha();
  });

  // Escape cierra lo que este abierto, primero el pedido y despues la ficha
  document.addEventListener('keydown', function (evento) {
    if (evento.key !== 'Escape') return;
    if (estado.pedidoAbierto) cerrarPedido();
    else if (estado.fichaActual) cerrarFicha();
  });

  // -------------------------------------------------------------------------
  // Pedido
  // -------------------------------------------------------------------------

  /** El negocio puede apagar los pedidos desde la configuracion de la planilla. */
  function pedidosActivos() {
    var config = (estado.datos && estado.datos.config) || {};
    if (!config.whatsapp) return false;   // sin WhatsApp no hay a donde mandarlo
    // [AUDITORIA H01] Respaldo sin reglas de caja confiables: solo consulta.
    if (estado.datos.reglasCaja === 'faltan') return false;
    return String(config.pedidos_activos || 'si').toLowerCase() !== 'no';
  }

  /**
   * [AUDITORIA H08] Lo guardado se sanea con los mismos topes que aplica la
   * base: cantidades de 1 a 999 y hasta 100 productos distintos. Antes una
   * cantidad de 5000 recuperada viajaba a WhatsApp y la base la rechazaba.
   */
  function leerPedido() {
    try {
      var guardado = JSON.parse(localStorage.getItem(CLAVE_PEDIDO) || '{}');
      var limpio = {};
      if (!guardado || typeof guardado !== 'object' || Array.isArray(guardado)) return limpio;
      Object.keys(guardado).slice(0, MAX_LINEAS).forEach(function (id) {
        var n = parseInt(guardado[id], 10);
        if (id.length <= 64 && n > 0) limpio[id] = Math.min(n, MAX_CANTIDAD);
      });
      return limpio;
    } catch (err) {
      return {};
    }
  }

  /**
   * [AUDITORIA H02] Referencia del pedido en curso. Se crea al armar el
   * mensaje, viaja en el texto de WhatsApp y en el registro, y se mantiene
   * mientras el contenido no cambie: tocar "Enviar" dos veces no duplica.
   */
  function refDelPedido() {
    if (!estado.refPedido) {
      estado.refPedido = nuevoUuid();
      try { localStorage.setItem(CLAVE_REF, estado.refPedido); } catch (err) { /* sin almacenamiento */ }
    }
    return estado.refPedido;
  }

  function leerRef() {
    try {
      var r = localStorage.getItem(CLAVE_REF) || '';
      return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(r) ? r : null;
    } catch (err) {
      return null;
    }
  }

  /** El contenido cambio: el proximo envio es otro pedido. */
  function renovarRef() {
    estado.refPedido = null;
    try { localStorage.removeItem(CLAVE_REF); } catch (err) { /* nada que hacer */ }
  }

  /**
   * Un pedido ya enviado que se cambia (otro producto, otra nota) sale con otra
   * ref y vuelve a llevar todo lo anterior. Sin aviso parecen dos pedidos, asi
   * que el nuevo dice a cual reemplaza, en WhatsApp y en la nota de la base.
   * Se recuerda aparte de `enviadoEn`, que se borra al volver a la lista.
   */
  function anotarUltimoEnvio(ref) {
    var anterior = refReemplazada();
    estado.ultimoEnvio = { ref: ref, reemplaza: anterior, cuando: Date.now() };
    try { localStorage.setItem(CLAVE_ULTIMO_ENVIO, JSON.stringify(estado.ultimoEnvio)); } catch (err) { /* vale para esta visita */ }
  }

  function leerUltimoEnvio() {
    try {
      var e = JSON.parse(localStorage.getItem(CLAVE_ULTIMO_ENVIO) || 'null');
      return e && typeof e.ref === 'string' && typeof e.cuando === 'number'
        ? { ref: e.ref, reemplaza: typeof e.reemplaza === 'string' ? e.reemplaza : '', cuando: e.cuando } : null;
    } catch (err) {
      return null;
    }
  }

  function olvidarUltimoEnvio() {
    estado.ultimoEnvio = null;
    try { localStorage.removeItem(CLAVE_ULTIMO_ENVIO); } catch (err) { /* nada que hacer */ }
  }

  /** Ref del pedido ya enviado al que reemplaza el actual, o '' si a ninguno. */
  function refReemplazada() {
    var e = estado.ultimoEnvio;
    if (!e || Date.now() - e.cuando > HORAS_HASTA_OLVIDAR * 3600 * 1000) return '';
    // Reintentar el mismo pedido conserva el aviso con el que salio.
    return e.ref === estado.refPedido ? e.reemplaza : e.ref;
  }

  function textoReemplazo() {
    var ref = refReemplazada();
    return ref ? 'Reemplaza al pedido: ' + refCorta(ref) : '';
  }

  /** Lo que se le muestra al cliente como numero de pedido. */
  function refCorta(ref) {
    return String(ref || '').slice(0, 8).toUpperCase();
  }

  function guardarPedido() {
    if (!Object.keys(estado.pedido).length) {
      modalidadPedido = '';
      olvidarUltimoEnvio();
      try { localStorage.removeItem(CLAVE_MODALIDAD); } catch (err) { /* sin almacenamiento */ }
    }
    // El feteado solo vale para lo que sigue en el pedido.
    Object.keys(estado.feteado).forEach(function (id) { if (!estado.pedido[id]) delete estado.feteado[id]; });
    try {
      localStorage.setItem(CLAVE_PEDIDO, JSON.stringify(estado.pedido));
      localStorage.setItem(CLAVE_FETEADO, JSON.stringify(Object.keys(estado.feteado)));
    } catch (err) { /* sin almacenamiento: vale para esta visita nomas */ }
  }

  function leerFeteado() {
    var f = {};
    try {
      var ids = JSON.parse(localStorage.getItem(CLAVE_FETEADO) || '[]');
      if (Array.isArray(ids)) ids.forEach(function (id) { if (typeof id === 'string' && estado.pedido[id]) f[id] = true; });
    } catch (err) { /* nada guardado */ }
    return f;
  }

  /** Cambia el feteado de un producto del pedido: es otro pedido (otra ref). */
  function fijarFeteado(id, valor) {
    if (!estado.pedido[id]) return;
    if (!!estado.feteado[id] === !!valor) return;
    if (valor) estado.feteado[id] = true; else delete estado.feteado[id];
    renovarRef();
    if (estado.enviadoEn) { marcarEnviado(null); mostrarVista('lista'); }
    guardarPedido();
    sincronizarFicha(id);
    dibujarPedido();
  }

  /** Marca o desmarca el pedido como ya enviado. */
  function marcarEnviado(cuando) {
    estado.enviadoEn = cuando;
    try {
      if (cuando) localStorage.setItem(CLAVE_ENVIADO, String(cuando));
      else localStorage.removeItem(CLAVE_ENVIADO);
    } catch (err) { /* nada que hacer */ }
  }

  /**
   * Al abrir la pagina: si el ultimo pedido ya se envio hace rato, se descarta
   * para que nadie arranque con el carrito de ayer. Si se envio recien, se
   * conserva; asi tocar "Enviar" por error no obliga a rehacerlo.
   */
  function recuperarPedido() {
    estado.pedido = leerPedido();
    estado.feteado = leerFeteado();
    modalidadPedido = leerModalidad();
    estado.refPedido = leerRef();
    estado.ultimoEnvio = leerUltimoEnvio();
    var enviado = null;
    try { enviado = parseInt(localStorage.getItem(CLAVE_ENVIADO) || '', 10); } catch (err) { /* */ }

    if (!enviado || isNaN(enviado)) { estado.enviadoEn = null; return; }

    if (Date.now() - enviado > HORAS_HASTA_OLVIDAR * 3600 * 1000) {
      estado.pedido = {};
      guardarPedido();
      marcarEnviado(null);
      renovarRef();
    } else {
      estado.enviadoEn = enviado;
    }
  }

  function cambiarCantidad(id, delta) {
    fijarCantidad(id, (estado.pedido[id] || 0) + delta);
  }

  function fijarCantidad(id, cantidad) {
    var producto = buscarProducto(id);
    if (!producto || producto.sinStock) return;

    var n = parseInt(cantidad, 10);
    if (isNaN(n) || n < 0) n = 0;
    if (n > MAX_CANTIDAD) n = MAX_CANTIDAD;

    var era = estado.pedido[id] || 0;

    // [AUDITORIA H08] Mismo tope de productos distintos que la base.
    if (!era && n && Object.keys(estado.pedido).length >= MAX_LINEAS) {
      avisar('El pedido admite hasta ' + MAX_LINEAS + ' productos distintos');
      refrescarPieza(id);
      sincronizarFicha(id);
      return;
    }

    if (n === 0) delete estado.pedido[id];
    else estado.pedido[id] = n;
    if (n !== era) renovarRef();

    // Tocar el pedido lo vuelve a poner en curso
    if (estado.enviadoEn) { marcarEnviado(null); mostrarVista('lista'); }

    guardarPedido();
    refrescarPieza(id);
    sincronizarFicha(id);
    dibujarPedido();

    if (!era && n) avisar(producto.nombre);
  }

  function quitarDelPedido(id) {
    delete estado.pedido[id];
    renovarRef();
    guardarPedido();
    refrescarPieza(id);
    sincronizarFicha(id);
    dibujarPedido();
  }

  function vaciarPedido() {
    var ids = Object.keys(estado.pedido);
    estado.pedido = {};
    marcarEnviado(null);
    renovarRef();
    guardarPedido();
    ids.forEach(refrescarPieza);
    mostrarVista('lista');
    dibujarPedido();
  }

  /**
   * Resuelve el pedido contra el catalogo actual. Un producto dado de baja o
   * sin stock desaparece del pedido en lugar de romperlo.
   */
  function lineasDelPedido() {
    var lineas = [];
    var huerfanos = [];

    Object.keys(estado.pedido).forEach(function (id) {
      var producto = buscarProducto(id);
      if (!producto || producto.sinStock) { huerfanos.push(id); return; }
      // [AUDITORIA H09] precio de la linea (ya redondeado) x cantidad.
      // El feteado suma el recargo al precio (por kg) antes de multiplicar.
      var base = precioDeLinea(producto);
      var feteado = !!estado.feteado[id] && admiteFeteado(producto);
      var precio = feteado && base !== null ? conRecargo(base, porcentajeFeteado()) : base;
      lineas.push({
        producto: producto,
        cantidad: estado.pedido[id],
        subtotal: precio === null ? null : redondear2(precio * estado.pedido[id]),
        feteado: feteado,
      });
    });

    if (huerfanos.length) {
      huerfanos.forEach(function (id) { delete estado.pedido[id]; });
      renovarRef();
      guardarPedido();
      // Se avisa una sola vez: al salir del pedido ya no se vuelven a contar.
      avisar(huerfanos.length === 1
        ? 'Sacamos un producto que ya no esta disponible'
        : 'Sacamos ' + huerfanos.length + ' productos que ya no estan disponibles');
    }

    return lineas;
  }

  function textoTotal(lineas) {
    var t = totalPedido(lineas);
    return t.total === null ? 'a confirmar' : formatearPrecio(t.total, t.moneda);
  }

  function textoTotalConBeneficio(lineas) {
    var beneficio = beneficioDelPedido(lineas);
    if (!beneficio || beneficio.tipo !== 'descuento') return textoTotal(lineas);
    return beneficio.total === null ? 'a confirmar' : formatearPrecio(beneficio.total, beneficio.moneda);
  }

  function cantidadTotal(lineas) {
    return lineas.reduce(function (suma, l) { return suma + l.cantidad; }, 0);
  }

  // ---------- Dibujado ----------

  function dibujarPedido() {
    var lineas = lineasDelPedido();
    var hayLineas = lineas.length > 0;

    var reemplazada = refReemplazada();
    $('pedido-reemplaza').hidden = !reemplazada;
    $('pedido-reemplaza-ref').textContent = refCorta(reemplazada);
    $('pedido-vacio').hidden = hayLineas;
    $('pedido-pie').hidden = !hayLineas;

    $('pedido-lineas').innerHTML = lineas.map(function (l) {
      var p = l.producto;
      var foto = p.imagenes && p.imagenes.length
        ? '<img class="pedido-foto" src="' + urlImagen(p.imagenes[0]) + '" data-alterna="' + urlImagenAlterna(p.imagenes[0]) + '" alt="" loading="lazy">'
        : '<div class="pedido-foto-vacia"></div>';

      var derecha = mostrarPrecios() && l.subtotal !== null
        ? '<span class="pedido-subtotal">' + escapar(formatearPrecio(l.subtotal, p.moneda)) + '</span>'
        : '<button class="enlace enlace-apagado" type="button" data-accion="quitar">Quitar</button>';

      return '' +
        '<li class="pedido-linea" data-id="' + escapar(p.id) + '">' +
          foto +
          '<div>' +
            '<div class="pedido-nombre">' + escapar(p.nombre) + '</div>' +
            '<div class="pedido-fila">' +
              '<div class="paso">' +
                '<button class="paso-btn" type="button" data-accion="restar" aria-label="Quitar uno">' + svgMenos() + '</button>' +
                '<input class="paso-valor" type="text" inputmode="numeric" value="' + l.cantidad +
                  '" data-accion="fijar" aria-label="Cantidad de ' + escapar(p.nombre) + '">' +
                '<button class="paso-btn" type="button" data-accion="sumar" aria-label="Sumar uno">' + svgMas() + '</button>' +
              '</div>' +
              '<span class="pedido-unidad">' + escapar(unidadDe(p, l.cantidad)) + '</span>' +
              derecha +
            '</div>' +
            (admiteFeteado(p)
              ? '<label class="pedido-feteado"><input type="checkbox" data-accion="feteado"' + (l.feteado ? ' checked' : '') +
                '> Feteada <span>(' + textoRecargo() + ' por kg)</span></label>'
              : '') +
          '</div>' +
        '</li>';
    }).join('');

    if (hayLineas && mostrarPrecios()) {
      var beneficio = beneficioDelPedido(lineas);
      var etiquetaTotal = beneficio && beneficio.tipo === 'descuento' ? 'Total con descuento' : 'Total estimado';
      $('pedido-total').innerHTML = '<span>' + etiquetaTotal + '</span><span>' +
        escapar(textoTotalConBeneficio(lineas)) + '</span>';
    } else if (hayLineas) {
      $('pedido-total').innerHTML = '<span>' + cantidadTotal(lineas) + ' items</span>';
    } else {
      $('pedido-total').innerHTML = '';
    }

    prepararEnvio(lineas);
    actualizarAyudaCodigo(lineas);
    actualizarCarrito(lineas);
    cerrarConfirmacion();
  }

  /** El acceso flotante al pedido aparece al sumar el primer producto. */
  function actualizarCarrito(lineas) {
    var activo = pedidosActivos();
    var config = (estado.datos && estado.datos.config) || {};
    var cuantos = cantidadTotal(lineas);

    $('carrito').hidden = !activo || !cuantos;
    var cuenta = $('carrito-cuenta');
    var cambio = cuenta.textContent !== String(cuantos);
    cuenta.textContent = cuantos;
    if (cambio && cuantos) {
      cuenta.classList.remove('salta');
      void cuenta.offsetWidth;
      cuenta.classList.add('salta');
    }

    // La consulta suelta solo tiene sentido si no hay pedidos
    $('cta-whatsapp').hidden = !config.whatsapp || activo;
  }

  // ---------- Panel ----------

  function mostrarVista(cual) {
    $('pedido-vista-lista').hidden = cual !== 'lista';
    $('pedido-vista-enviado').hidden = cual !== 'enviado';
  }

  function abrirPedido() {
    dibujarPedido();
    prepararVerificacion();
    if (estado.enviadoEn) {
      resumenEnviado(lineasDelPedido());
      mostrarRegistro({ estado: '' }, []);
    }
    mostrarVista(estado.enviadoEn ? 'enviado' : 'lista');
    estado.pedidoAbierto = true;
    mostrarSuave($('pedido-velo'));
    mostrarSuave($('pedido'));
    marcarPedidoAbierto(true);
    document.body.style.overflow = 'hidden';
    $('pedido-cerrar').focus();
    sincronizarHistorial();
  }

  function cerrarPedido() {
    estado.pedidoAbierto = false;
    ocultarSuave($('pedido'), 260);
    ocultarSuave($('pedido-velo'), 260);
    marcarPedidoAbierto(false);
    if (!estado.fichaActual) document.body.style.overflow = '';
    cerrarConfirmacion();
    dibujarPedido();
    setTimeout(sincronizarHistorial, 0);
  }

  function marcarPedidoAbierto(abierto) {
    $('carrito').setAttribute('aria-expanded', String(abierto));
  }

  $('carrito').addEventListener('click', abrirPedido);
  $('pedido-cerrar').addEventListener('click', cerrarPedido);
  $('pedido-velo').addEventListener('click', cerrarPedido);

  $('pedido-lineas').addEventListener('click', function (evento) {
    var control = evento.target.closest('[data-accion]');
    if (!control) return;
    var id = control.closest('.pedido-linea').dataset.id;
    if (control.dataset.accion === 'sumar') cambiarCantidad(id, 1);
    if (control.dataset.accion === 'restar') cambiarCantidad(id, -1);
    if (control.dataset.accion === 'quitar') quitarDelPedido(id);
  });

  $('pedido-lineas').addEventListener('change', function (evento) {
    var fet = evento.target.closest('[data-accion="feteado"]');
    if (fet) { fijarFeteado(fet.closest('.pedido-linea').dataset.id, fet.checked); return; }
    var campo = evento.target.closest('[data-accion="fijar"]');
    if (!campo) return;
    fijarCantidad(campo.closest('.pedido-linea').dataset.id, campo.value);
  });

  // ---------- Vaciar, con confirmacion propia (nada de dialogos del navegador) ----------

  function cerrarConfirmacion() {
    $('pedido-vaciar-confirmar').hidden = true;
    $('pedido-vaciar').hidden = false;
    $('pedido-copiar').hidden = false;
  }

  $('pedido-vaciar').addEventListener('click', function () {
    if (!Object.keys(estado.pedido).length) return;
    $('pedido-vaciar').hidden = true;
    $('pedido-copiar').hidden = true;
    $('pedido-vaciar-confirmar').hidden = false;
  });

  $('pedido-vaciar-no').addEventListener('click', cerrarConfirmacion);
  $('pedido-vaciar-si').addEventListener('click', function () {
    vaciarPedido();
    avisar('Pedido vaciado');
  });

  // ---------- Datos del cliente ----------

  ['pedido-nombre', 'pedido-nota', 'pedido-codigo'].forEach(function (id) {
    $(id).addEventListener('input', function () {
      if (id === 'pedido-codigo') {
        $('pedido-codigo').value = normalizarCodigoPedido($('pedido-codigo').value);
        renovarRef();
      } else if (estado.ultimoEnvio && estado.ultimoEnvio.ref === estado.refPedido) {
        // La base ignora una ref repetida: sin renovarla, el nombre o la nota
        // corregidos despues de enviar no se guardarian.
        renovarRef();
      }
      try {
        localStorage.setItem(CLAVE_CLIENTE, JSON.stringify({
          nombre: $('pedido-nombre').value, nota: $('pedido-nota').value,
          codigo: $('pedido-codigo').value,
        }));
      } catch (err) { /* sin almacenamiento: se pierde al cerrar */ }
      if (!$('pedido-pie').hidden) dibujarPedido();
    });
  });

  /**
   * [AUDITORIA H15] Otra pestania cambio el pedido: se toma su version en
   * lugar de pisarla con la copia vieja de esta en el proximo guardado.
   * Solo lee: no escribe, asi dos pestanias no se rebotan eventos.
   */
  window.addEventListener('storage', function (evento) {
    if (evento.key !== null && [CLAVE_PEDIDO, CLAVE_ENVIADO, CLAVE_REF, CLAVE_FETEADO, CLAVE_MODALIDAD, CLAVE_ULTIMO_ENVIO].indexOf(evento.key) === -1) return;
    var antes = Object.keys(estado.pedido);
    estado.pedido = leerPedido();
    estado.feteado = leerFeteado();
    modalidadPedido = leerModalidad();
    estado.refPedido = leerRef();
    estado.ultimoEnvio = leerUltimoEnvio();
    var enviado = null;
    try { enviado = parseInt(localStorage.getItem(CLAVE_ENVIADO) || '', 10); } catch (err) { /* */ }
    estado.enviadoEn = enviado && !isNaN(enviado) ? enviado : null;
    if (!estado.datos) return;
    antes.concat(Object.keys(estado.pedido)).forEach(refrescarPieza);
    if (estado.fichaActual) sincronizarFicha(estado.fichaActual.id);
    if (estado.pedidoAbierto && !estado.enviadoEn) mostrarVista('lista');
    dibujarPedido();
  });

  function recordarCliente() {
    try {
      var guardado = JSON.parse(localStorage.getItem(CLAVE_CLIENTE) || '{}');
      $('pedido-nombre').value = guardado.nombre || '';
      $('pedido-nota').value = guardado.nota || '';
      $('pedido-codigo').value = normalizarCodigoPedido(guardado.codigo || '');
    } catch (err) { /* sin datos previos */ }
  }

  // ---------- Mensaje de WhatsApp ----------

  /**
   * Arma el texto del pedido. Detallado incluye cantidades y subtotales;
   * compacto, solo "2x Producto".
   */
  function textoDelPedido(lineas, modo, tope, sinCliente) {
    var config = (estado.datos && estado.datos.config) || {};
    var conPrecios = mostrarPrecios();
    // [AUDITORIA H02] La referencia une el mensaje con el registro en la base.
    // Formato pedido por el usuario (19/10/2026): Ref y Cliente arriba, productos sin numerar
    // y, en la panceta, siempre si va feteada o no.
    var partes = ['*Pedido - ' + (config.negocio_nombre || 'Catalogo') + '*', 'Ref: ' + refCorta(refDelPedido())];
    if (textoReemplazo()) partes.push(textoReemplazo());
    partes.push(textoModalidad());
    var cliente = datosCliente();
    if (!sinCliente) {
      if (cliente.nombre) partes.push('Cliente: ' + cliente.nombre);
      if (cliente.nota) partes.push('Nota: ' + cliente.nota);
    }
    var beneficio = beneficioDelPedido(lineas);
    var codigoIngresado = normalizarCodigoPedido($('pedido-codigo').value);
    if (beneficio) {
      partes.push('Codigo: ' + beneficio.codigo + (beneficio.referencia ? ' — ' + beneficio.referencia : ''));
    } else if (codigoIngresado) {
      partes.push('Codigo informado: ' + codigoIngresado + ' (a validar)');
    }
    partes.push('');
    var visibles = tope ? lineas.slice(0, tope) : lineas;

    visibles.forEach(function (l) {
      var p = l.producto;
      var fet = admiteFeteado(p) ? (l.feteado ? 'Feteada (' + textoRecargo() + ')' : 'Sin fetear') : '';
      var conSubtotal = conPrecios && l.subtotal !== null;
      if (modo === 'compacto') { partes.push(l.cantidad + 'x ' + p.nombre + (fet ? ' - ' + fet.toLowerCase() : '')); return; }
      if (modo === 'corto') {
        var unidad = unidadDe(p, l.cantidad);
        var cuanto = /^unidad/.test(unidad) ? l.cantidad + 'x ' : l.cantidad + ' ' + unidad + ' de ';
        partes.push([cuanto + p.nombre, fet && fet.toLowerCase(),
          // El espacio fijo del precio ocupa el doble en el enlace.
          conSubtotal && formatearPrecio(l.subtotal, p.moneda).replace(/\s/g, ' ')].filter(Boolean).join(' - '));
        return;
      }
      var titulo = p.nombre + (p.sku ? ' (' + p.sku + ')' : '');
      var renglon = '   ' + l.cantidad + ' ' + unidadDe(p, l.cantidad);
      if (soloPorCaja(p)) renglon += ' de ' + contenidoCaja(p);
      else if (seCuentaPorCaja(p) && p.unidadesCaja > 1) renglon += ' de ' + p.unidadesCaja;
      if (conSubtotal) renglon += ' - ' + formatearPrecio(l.subtotal, p.moneda);
      partes.push(titulo, renglon);
      if (fet) partes.push('   ' + fet);
    });

    if (tope && lineas.length > tope) {
      partes.push('', '...y ' + (lineas.length - tope) + ' productos mas que no entraron en este mensaje.');
    }

    if (conPrecios) {
      if (modo === 'compacto') partes.push('', '(Va sin precio por producto)');
      // El total es SIEMPRE el del pedido completo, aunque el detalle venga
      // recortado: mandar un total parcial haria cotizar de menos.
      if (beneficio && beneficio.tipo === 'descuento' && beneficio.importe !== null) {
        partes.push('', 'Descuento (' + beneficio.porcentaje + '%): -' + formatearPrecio(beneficio.importe, beneficio.moneda));
        partes.push('*Total con descuento: ' + textoTotalConBeneficio(lineas) + '*');
      } else {
        partes.push('', '*Total estimado: ' + textoTotal(lineas) + '*');
      }
      if (tope && lineas.length > tope) {
        partes.push('(el total incluye los ' + lineas.length + ' productos del pedido)');
      }
    }
    partes.push('(Esperando confirmación de la cotización)');

    if (sinCliente && (cliente.nombre || cliente.nota)) partes.push('', '(Los datos del cliente no entraron en este mensaje.)');
    return partes.join('\n');
  }

  /**
   * Elige la version que entra en un enlace de WhatsApp.
   *
   * [AUDITORIA H12] Antes bajaba de a 5 lineas hasta 1 y devolvia ese texto
   * aunque siguiera sin entrar (por ejemplo con una nota larga). Ahora busca
   * el mayor numero de lineas que entra (busqueda binaria) y, si ni con una
   * linea alcanza, deja afuera los datos del cliente. Siempre devuelve un
   * texto que entra.
   *
   * Orden: completo; un renglon por producto con precio; lo mismo sin precio
   * (`sinPrecios`); y si tampoco entra, `afuera` cuenta los que no se listan.
   */
  function textoQueEntra(lineas) {
    var cabe = function (t) { return encodeURIComponent(t).length <= LIMITE_URL; };

    var completo = ['detallado', 'corto'].map(function (modo) { return textoDelPedido(lineas, modo); }).filter(cabe)[0];
    if (completo) return { texto: completo, sinPrecios: false, afuera: 0 };

    var compacto = textoDelPedido(lineas, 'compacto');
    if (cabe(compacto)) return { texto: compacto, sinPrecios: mostrarPrecios(), afuera: 0 };

    var sinCliente = !cabe(textoDelPedido(lineas, 'compacto', 1));
    var bajo = 1, alto = lineas.length - 1;
    while (bajo < alto) {
      var medio = Math.ceil((bajo + alto) / 2);
      if (cabe(textoDelPedido(lineas, 'compacto', medio, sinCliente))) bajo = medio;
      else alto = medio - 1;
    }
    var texto = textoDelPedido(lineas, 'compacto', bajo, sinCliente);
    // Ultima red: un nombre de producto absurdo no puede romper el enlace.
    while (!cabe(texto)) texto = Array.from(texto).slice(0, Math.floor(Array.from(texto).length * 0.9)).join('');
    return { texto: texto, sinPrecios: mostrarPrecios(), afuera: Math.max(0, lineas.length - bajo) };
  }


  function textoModalidad() {
    return modalidadPedido === 'retiro' ? 'Modalidad: Retiro' : 'Modalidad: Envío';
  }
  var CLAVE_MODALIDAD = 'vista_integrada_modalidad_v1';
  var modalidadPedido = '';

  function leerModalidad() {
    if (!Object.keys(estado.pedido).length) return '';
    try {
      var valor = localStorage.getItem(CLAVE_MODALIDAD);
      return valor === 'envio' || valor === 'retiro' ? valor : '';
    } catch (err) {
      return '';
    }
  }

  function totalDisponibleParaEnvio(lineas) {
    var beneficio = beneficioDelPedido(lineas);
    var importe = beneficio && beneficio.tipo === 'descuento' ? beneficio : totalPedido(lineas);
    return importe.moneda === 'ARS' && mostrarPrecios() ? importe.total : null;
  }

  function estadoEntrega(lineas) {
    var total = totalDisponibleParaEnvio(lineas);
    var faltante = total === null ? null : Math.max(0, redondear2(atencion.minimoEnvio - total));
    return { faltante: faltante, permitido: modalidadPedido === 'retiro' || (modalidadPedido === 'envio' && faltante === 0) };
  }

  function actualizarEntrega(lineas) {
    var entrega = estadoEntrega(lineas);
    var config = (estado.datos && estado.datos.config) || {};
    var textos = condiciones(config.direccion, atencion);
    $('pedido-entrega').querySelectorAll('input').forEach(function (radio) {
      radio.checked = radio.value === modalidadPedido;
    });
    $('pedido-entrega-info').textContent = modalidadPedido === 'retiro' ? textos.retiro :
      (modalidadPedido ? '' : 'Elegí envío o retiro para continuar. ') + textos.minimo;
    var bloqueado = modalidadPedido === 'envio' && !entrega.permitido;
    $('pedido-envio-aviso').hidden = !bloqueado;
    if (bloqueado) {
      $('pedido-envio-faltante').textContent = entrega.faltante === null
        ? 'Primero necesitamos cotizar el total en pesos. Consultanos o elegí retiro.'
        : 'Te faltan ' + formatearPrecio(entrega.faltante, 'ARS') + ' para el envío.';
    }
    if (entrega.permitido) $('pedido-entrega').classList.remove('falta');
    $('pedido-copiar').disabled = !entrega.permitido || !lineas.length || !pedidosActivos();
    return entrega.permitido;
  }

  /** Tocaron Enviar sin poder enviar: lleva a lo que falta, que puede estar fuera de la vista. */
  function senalarEntrega() {
    var caja = $('pedido-entrega');
    var foco = modalidadPedido ? $('pedido-elegir-retiro') : caja.querySelector('input');
    caja.classList.add('falta');
    foco.focus({ preventScroll: true });
    caja.scrollIntoView({ block: 'center', behavior: quietud.matches ? 'instant' : 'smooth' });
    avisar(modalidadPedido ? $('pedido-envio-faltante').textContent : 'Falta elegir envío o retiro');
  }

  function elegirModalidad(valor) {
    if (modalidadPedido !== valor) {
      modalidadPedido = valor;
      renovarRef();
      try { localStorage.setItem(CLAVE_MODALIDAD, valor); } catch (err) { /* vale para esta visita */ }
    }
    prepararEnvio(lineasDelPedido());
  }

  $('pedido-entrega').addEventListener('change', function (evento) {
    if (evento.target.name === 'modalidad-pedido') elegirModalidad(evento.target.value);
  });
  $('pedido-elegir-retiro').addEventListener('click', function () {
    elegirModalidad('retiro');
    $('pedido-entrega').querySelector('[value="retiro"]').focus();
  });
  $('pedido-seguir-comprando').addEventListener('click', function () {
    cerrarPedido();
    mostrarCatalogo(true);
    $('catalogo-titulo').focus({ preventScroll: true });
    $('catalogo-filtros').scrollIntoView({ behavior: quietud.matches ? 'instant' : 'smooth' });
  });

  function textoAfuera(cuantos) {
    return cuantos === 1 ? '1 producto no entra en el mensaje.' : cuantos + ' productos no entran en el mensaje.';
  }

  function prepararEnvio(lineas) {
    var config = (estado.datos && estado.datos.config) || {};
    var boton = $('pedido-enviar');

    var habilitado = actualizarEntrega(lineas) && !!config.whatsapp && lineas.length > 0 && pedidosActivos();
    boton.setAttribute('aria-disabled', String(!habilitado));
    if (!habilitado) {
      boton.removeAttribute('href');
      $('pedido-largo').hidden = true;
      return;
    }

    var armado = textoQueEntra(lineas);
    boton.href = './mensaje-demo.html#' + String(config.whatsapp).replace(/[^0-9]/g, '') +
      '?text=' + encodeURIComponent(armado.texto);
    $('pedido-largo').hidden = !armado.sinPrecios && !armado.afuera;
    $('pedido-largo-motivo').textContent = armado.afuera
      ? textoAfuera(armado.afuera) : 'El mensaje sale sin el precio de cada producto.';
  }

  /**
   * [AUDITORIA H02] Abrir WhatsApp no prueba que el mensaje se haya mandado:
   * eso lo decide el cliente en WhatsApp. Por eso la confirmacion dice lo que
   * de verdad paso ("abrimos WhatsApp con tu pedido") y aparte muestra si el
   * pedido quedo registrado en la base, que es lo unico que podemos saber.
   */
  function resumenEnviado(lineas) {
    var cuantos = lineas.length === 1 ? '1 producto' : lineas.length + ' productos';
    $('enviado-detalle').textContent = 'Abrimos el mensaje de prueba (' + cuantos +
      (mostrarPrecios() ? ', ' + textoTotalConBeneficio(lineas) : '') +
      ').';
    var afuera = textoQueEntra(lineas).afuera;
    $('enviado-largo').hidden = !afuera;
    $('enviado-largo-motivo').textContent = afuera ? textoAfuera(afuera) : '';
    $('enviado-ref').textContent = estado.refPedido ? 'Pedido ' + refCorta(estado.refPedido) : '';
  }

  /** Estado del registro en la base, debajo de la confirmacion. */
  function mostrarRegistro(resultado, lineas) {
    var caja = $('enviado-registro');
    var texto = '';
    if (resultado.estado === 'enviando') {
      texto = 'Registrando el pedido...';
    } else if (resultado.estado === 'registrado') {
      texto = 'Pedido registrado.';
      var t = totalPedido(lineas);
      if (mostrarPrecios() && resultado.total !== null && t.total !== null && Math.abs(resultado.total - t.total) >= 0.01) {
        texto += ' Total con los precios de hoy: ' + formatearPrecio(resultado.total, t.moneda) + '.';
      }
      if (resultado.codigoPromocional && resultado.descuento !== null && resultado.descuento > 0 && resultado.totalConDescuento !== null) {
        texto += ' ' + resultado.codigoPromocional + ' aplicado: -' + formatearPrecio(resultado.descuento, t.moneda) +
          '. Total con descuento: ' + formatearPrecio(resultado.totalConDescuento, t.moneda) + '.';
      }
    } else if (resultado.estado === 'rechazado') {
      texto = (resultado.mensaje || 'No pudimos registrar el pedido.') +
        ' Igual podes mandarlo por WhatsApp y lo revisamos ahi.';
    } else if (resultado.estado === 'sin_conexion') {
      texto = 'No pudimos registrar el pedido (sin conexion). El mensaje de WhatsApp igual vale.';
    }
    caja.textContent = texto;
    caja.hidden = !texto;
    caja.classList.toggle('alerta', resultado.estado === 'rechazado' || resultado.estado === 'sin_conexion');
  }

  var registrosEnCurso = new Set();
  $('pedido-enviar').addEventListener('click', function (evento) {
    var lineas = lineasDelPedido();
    if (!$('pedido-enviar').hasAttribute('href') || !lineas.length || !pedidosActivos() || !estadoEntrega(lineas).permitido) {
      evento.preventDefault();
      if (lineas.length && pedidosActivos()) senalarEntrega();
      return;
    }

    // El href ya lleva esta misma referencia (prepararEnvio -> textoDelPedido).
    var ref = refDelPedido();
    if (registrosEnCurso.has(ref)) { evento.preventDefault(); return; }
    registrosEnCurso.add(ref);
    anotarUltimoEnvio(ref);
    marcarEnviado(Date.now());
    resumenEnviado(lineas);
    mostrarRegistro({ estado: 'enviando' }, lineas);
    mostrarVista('enviado');

    anotarPedido(lineas, ref).then(function (resultado) {
      if (estado.refPedido !== ref) return;   // el pedido cambio mientras tanto
      mostrarRegistro(resultado, lineas);
      // Un producto dejo de estar disponible: se refresca el catalogo para
      // que el pedido se corrija solo.
      if (resultado.codigo === 'productos_no_disponibles') consultarCatalogo();
    }).finally(function () { registrosEnCurso.delete(ref); });
  });

  $('enviado-nuevo').addEventListener('click', function () {
    vaciarPedido();
    cerrarPedido();
  });

  $('enviado-volver').addEventListener('click', function () {
    marcarEnviado(null);
    mostrarVista('lista');
    dibujarPedido();
  });

  $('pedido-copiar').addEventListener('click', function () {
    var lineas = lineasDelPedido();
    if (!lineas.length || !pedidosActivos() || !estadoEntrega(lineas).permitido) return;
    var texto = textoDelPedido(lineas, 'detallado');   // al copiar no hay limite de largo

    if (navigator.clipboard) {
      navigator.clipboard.writeText(texto)
        .then(function () { avisar('Pedido copiado'); })
        .catch(function () { avisar('No se pudo copiar'); });
    } else {
      avisar('Tu navegador no permite copiar automaticamente');
    }
  });

  // -------------------------------------------------------------------------
  // Tema claro / oscuro
  // -------------------------------------------------------------------------

  /**
   * Tres estados posibles: 'claro', 'oscuro' o nada guardado, que significa
   * seguir al sistema. El interruptor solo alterna entre los dos primeros; la
   * primera vez arranca en lo que prefiera el sistema operativo.
   */
  function temaGuardado() {
    try { return localStorage.getItem(CLAVE_TEMA) || ''; } catch (err) { return ''; }
  }

  function esOscuro() {
    if (!MODO_OSCURO) return false;
    var guardado = temaGuardado();
    if (guardado) return guardado === 'oscuro';
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  function aplicarTema(oscuro) {
    document.documentElement.setAttribute('data-theme', oscuro ? 'dark' : 'light');
    var boton = $('tema');
    boton.hidden = !MODO_OSCURO;
    boton.setAttribute('aria-checked', oscuro ? 'true' : 'false');
    boton.setAttribute('aria-label', oscuro ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro');
  }

  $('tema').addEventListener('click', function () {
    if (!MODO_OSCURO) return;
    var ahora = !esOscuro();
    try { localStorage.setItem(CLAVE_TEMA, ahora ? 'oscuro' : 'claro'); } catch (err) { /* sin espacio: igual cambia */ }
    aplicarTema(ahora);
  });

  // ---------- Buscador del celular: una lupa que abre el campo sobre la barra ----------

  (function () {
    var barra = document.querySelector('.barra');
    var abrir = $('abrir-buscar');
    var cerrar = $('cerrar-buscar');
    if (!barra || !abrir || !cerrar) return;

    function mostrar(si) {
      barra.classList.toggle('buscando', si);
      abrir.setAttribute('aria-expanded', si ? 'true' : 'false');
      if (si) $('buscar').focus();
    }
    abrir.addEventListener('click', function () { mostrar(true); });
    cerrar.addEventListener('click', function () {
      $('buscar').value = '';
      $('buscar').dispatchEvent(new Event('input', { bubbles: true }));
      mostrar(false);
    });
    $('buscar').addEventListener('blur', function () {
      if (!this.value) mostrar(false);
    });
  })();

  // Mientras el usuario no haya elegido, el sitio sigue al sistema en vivo.
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function (e) {
    if (MODO_OSCURO && !temaGuardado()) aplicarTema(e.matches);
  });

  // -------------------------------------------------------------------------
  // Arranque
  // -------------------------------------------------------------------------

  /**
   * Service Worker (sw.js): guarda la cascara del sitio para que abra sin
   * conexion. Los datos no pasan por ahi (ver leerCache). Si el navegador no
   * lo soporta o falla, el sitio funciona igual que siempre.
   */
  function registrarServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    var seguro = location.protocol === 'https:' || /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
    if (!seguro) return;
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function (err) {
        if (window.console) console.warn('No se pudo registrar el modo sin conexion:', err && err.message);
      });
    });
  }

  aplicarTema(esOscuro());

  iniciarPortada(quietud);
  configurarInicio({}, '', atencion);

  iniciarVideoCompra(CFG.VIDEO_COMO_COMPRAR);
  arrastrable($('destacados-pista'), false);   // sin rueda: esta arriba y no debe trabar el scroll de la pagina

  recuperarPedido();
  recordarCliente();
  leerBusquedaDeUrl();
  iniciar();
})();
