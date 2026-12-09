# Revisión e integración del catálogo Marcial

9 de diciembre de 2026. Propuesta preparada en la rama local `integracion/catalogo-diciembre`, a partir de la versión que atendía a los clientes ese día. La vista previa lee el catálogo público y simula la salida a WhatsApp.

**Revisión visual posterior.** A pedido de Marcial, «Cómo comprar» pasó debajo del banner y los destacados van a continuación. La guía de 16 segundos mencionada en la auditoría correspondía a la primera versión. El video definitivo se incorpora con `VIDEO_COMO_COMPRAR` en `docs/config.js`. Hasta entonces la sección muestra los tres pasos en texto. En el celular se reemplazó la barra inferior por un acceso al pedido con productos y una burbuja de WhatsApp. Las preguntas y el contacto están al pie.

## Qué se publicó el 8 de diciembre

Los dos commits cambiaron la portada, las imágenes de inicio, los estilos, el precio que se destaca en las tarjetas y el flujo de envío o retiro. Su alcance en Git fue el sitio público en `docs/`. Las diferencias revisadas no incluyen ediciones a productos, a la sincronización de precios, a SQL ni a Apps Script. El historial identifica la cuenta que publicó, pero no permite identificar al operador. [Cambios publicados](https://github.com/oscarbiach/Catalogo-Marcial/compare/ccb2b13...db437d3)

La conversación del equipo confirma el mínimo para reparto, el retiro sin mínimo, la cobertura y los medios de pago. Allí el catálogo plegado por categoría todavía era una propuesta. El titular confirmó posteriormente los horarios de retiro de lunes a viernes de 8:30 a 17:00 y los sábados de 9:00 a 13:00.

## Qué encontré y cómo quedó

| Tema | Evidencia en la versión publicada | Decisión en la propuesta |
|---|---|---|
| Portada y catálogo | El menú, los anuncios repetidos y las instrucciones desplazaban el acceso a los productos. El título de portada del panel había perdido su conexión. | Foto institucional con acento amarillo, título del panel y estado de retiro en hora argentina. El botón «Ver catálogo» lleva a la grilla completa. Los cinco tipos de negocio y las categorías con fotos son opcionales. |
| Selección comercial | La selección manual podía ocupar el primer puesto aunque el orden de pedidos fuera otro. | «Los más pedidos del catálogo» sigue la posición de Supabase, con los productos disponibles. «Recomendados por Marcial» conserva la selección manual. Si entra el respaldo de la planilla se muestran destacados. El carrusel se recorre con el dedo o las flechas. |
| Precio | La nueva tarjeta destacaba el importe de la caja, pero el orden por precio seguía comparando el valor unitario anterior. La ficha había perdido equivalencias. | Se muestra el precio de lo que suma el botón, su unidad y, cuando corresponde, el contenido o el equivalente de la caja. El orden por precio usa ese mismo importe. |
| Envío | Con un precio faltante se podía calcular un faltante falso. Con precios ocultos o monedas mezcladas se podía habilitar el envío. «Copiar» tenía un camino distinto de «Enviar». | Envío gratis desde $50.000 **después de descuentos**, siguiendo el criterio publicado. Por debajo se puede sumar mercadería o retirar. Un total sin cotización en pesos ofrece consulta o retiro. Copiar y enviar aplican la misma condición. |
| Registro | La modalidad estaba en WhatsApp y faltaba en el pedido registrado. El botón bloqueado tampoco orientaba a quien volvía a un carrito guardado. | Se explica la elección pendiente. La modalidad viaja en WhatsApp y en la nota del registro, incluso con la versión actual de la base. Se conserva la referencia en reintentos. El carrito tiene un único desplazamiento para poder editar cantidades aun con el aviso desplegado. |
| Información y ayuda | La dirección y las condiciones estaban repetidas en varios lugares. El botón del PDF podía llevar a una sección de la web. | La dirección del panel alimenta el mapa y el retiro. La ayuda, las preguntas y el carrito comparten las condiciones. El enlace al PDF aparece cuando hay una lista configurada. La guía de 16 segundos muestra la interfaz integrada y la elección entre envío y retiro. |
| Accesibilidad y uso en el teléfono | El control del anuncio precedía al enlace para saltar al catálogo. El carrusel mantenía un temporizador incluso estando fuera de vista. | El primer enlace de teclado salta al catálogo. El carrusel se mueve por decisión del cliente, y la ayuda se cierra con Escape. Los estilos nuevos usan los colores del proyecto y la opción de movimiento reducido. |

El orden vigente de Supabase se calcula con los ítems de pedidos que esa base registra y la posición de la planilla como desempate. La configuración leída indicaba una ventana de 90 días. Para interpretar ese orden como ventas totales de Marcial habría que comprobar también la incorporación de los otros canales. [Cálculo del ranking](../supabase/02-sincronizacion.sql)

## Operación

La hoja de configuración admite las claves opcionales `envio_minimo_ars`, `envio_zonas`, `envio_dias`, `medios_pago`, `retiro_lunes_viernes` y `retiro_sabado`. Se publican por el mecanismo existente de sincronización. El mínimo se escribe en pesos enteros, las zonas separadas por comas y el horario como `08:30-17:00`. Si faltan valores se usan las condiciones confirmadas. El mapa sigue tomando `direccion` y el título `banner_titulo`. [Configuración de atención](../docs/assets/js/atencion.js)

La validación del mínimo ocurre en el catálogo. El operador sigue confirmando por WhatsApp los pedidos al peso, la dirección de entrega y las cotizaciones. La configuración pública revisada enviaba los códigos promocionales en la nota del registro. Para conciliación, el total con descuento se lee en el mensaje de WhatsApp. Una columna de modalidad o una validación obligatoria del mínimo para otros canales serían cambios independientes de la base.

## Verificación

| Comprobación | Resultado |
|---|---|
| Versión publicada `db437d3` con su suite original | 12 de 22 casos de navegador aprobados. El caso de transparencia pasó en esta máquina. Los fallos incluían una búsqueda de prueba sin producto coincidente, una prueba que abría una caché obsoleta y recorridos viejos que omitían elegir modalidad. |
| Versión integrada | 26 de 26 pruebas de navegador aprobadas en Edge con los servicios simulados. Incluyen el mínimo exacto, descuento, referencia, cotización, precios por caja, rubros, búsqueda al recargar, transparencia y uso sin conexión. |
| Lógica, función de registro y planilla simulada | 60 comprobaciones aprobadas. Incluyen horarios de apertura y cierre y casos de precios desconocidos. |
| Base temporal | 38 comprobaciones SQL aprobadas sobre PostgreSQL local. |
| Vista previa con datos públicos reales | 263 productos cargados a 390 y a 1440 píxeles de ancho. Se verificaron la guía, la búsqueda de los dos blends y un pedido de prueba con retiro y ARC1. Cero envíos de prueba a WhatsApp o al registro real. |
| Pantalla estrecha y ajustes opcionales | A 320 píxeles se comprobó que el primer foco de teclado llega al catálogo, que el tema oscuro se aplica al habilitarlo y que la ausencia de PDF o dirección oculta esos enlaces. Un mínimo y un horario de sábado simulados desde la configuración se reflejaron en las pantallas correspondientes. |

Para recrear la vista, ejecutar `node pruebas/crear-vista-previa.cjs <carpeta-de-salida>` y servir esa carpeta por HTTP. La copia usa un carrito separado y abre un mensaje local de demostración. El sitio de producción se construye desde `docs/`.

El próximo paso de publicación es revisar esta vista en el teléfono y aprobar la propuesta en un pull request. El 9 de diciembre GitHub informaba `main` sin protección y sin reglas de rama activas. Para que otro cambio directo no vuelva a salir con pruebas fallidas, corresponde exigir un pull request, revisión y los controles **Sitio (Playwright)** y **Base (Postgres)** en esa rama. Es un ajuste pendiente en GitHub. [Reglas del repositorio](https://github.com/oscarbiach/Catalogo-Marcial/settings/rules)
