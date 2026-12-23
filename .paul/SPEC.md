# Spec: Reclamos Carestino

El código va en inglés y los textos de pantalla en español rioplatense.

## Flujo

1. El cliente escribe en el chat y el mensaje se guarda.
2. **Llamada 1, extracción:** la IA lee los mensajes del caso y la foto, y devuelve hechos.
3. **Reglas:** funciones puras calculan prioridad, vencimiento, cobertura, acción y aprobación.
4. El cliente ve el acuse en `/caso/[id]`.
5. **Llamada 2, borrador:** la IA redacta la respuesta con los hechos y el resultado de las reglas. Corre después de contestarle al cliente.
6. El equipo revisa, edita, envía, marca la acción y cierra.

Son dos llamadas porque el borrador tiene que conocer el resultado de las reglas.
Con una sola, la IA podría confirmarle a R-10 una garantía vencida.

## Pantallas

| Ruta | Contenido |
|---|---|
| `/` | Chat nuevo: nombre, mensaje, foto y datos opcionales del pedido |
| `/caso/[id]` | El mismo chat con el caso ya creado: acuse, aviso de seguridad, datos que faltan, respuesta del equipo y campo para seguir escribiendo |
| `/equipo` | Bandeja ordenada, motivo de la prioridad, selector de rol, botón para cargar los ejemplos |
| `/equipo/[id]` | Mensajes, foto, hechos, reglas, borrador editable y acciones |
| `/benchmark` | Esperado contra obtenido, puntaje y botón para volver a correr |

### Qué responde el chat

El chat no conversa libremente: arma sus mensajes con plantillas y los hechos extraídos.
Así no puede prometer algo que el equipo no aprobó.
Lo que el cliente escribe en `/caso/[id]` se suma a ese caso por su id, sin depender del nombre ni del producto.
Un mensaje nuevo en un caso resuelto lo vuelve a abrir.

### Las reglas, explicadas al cliente

Las cuatro reglas tienen un texto fijo en `lib/domain.ts`, que usan el chat, los borradores y la pantalla.
Los números salen de las constantes de `lib/rules.ts`, así que un cambio en vivo actualiza también lo que lee el cliente.

| Tema | Texto para el cliente |
|---|---|
| `shipping_cutoff` | Los envíos del día salen a las 14. Podés cambiar la dirección o cancelar hasta las 12 de ese día. |
| `replacement` | Si falta algo, o el producto llegó equivocado o dañado, lo reponemos sin cargo si nos avisás dentro de los 10 días de la entrega. |
| `warranty` | Las fallas tienen garantía por 1 año desde la compra. |
| `refund_approval` | Las devoluciones de más de $100.000 las tiene que aprobar la persona encargada. |

- **Siempre visibles:** el chat tiene un bloque plegable "Cómo trabajamos" con las cuatro.
- **Aplicadas al caso:** el acuse muestra la regla que corresponde y qué implica. Por ejemplo: "Tu entrega es hoy, así que estás a tiempo hasta las 12".
- **Si pregunta por una regla:** la IA marca el tema en `policyTopics` y el chat contesta al instante con el texto fijo.

El chat explica la regla y las fechas, pero no confirma una reposición ni una devolución: eso lo decide una persona.

### Prueba por consola

`npm run try -- "mensaje" [foto]` muestra hechos, reglas y borrador sin abrir la web ni guardar nada.
Sirve para ajustar el prompt rápido.

## Archivos

| Archivo | Responsabilidad |
|---|---|
| `lib/domain.ts` | Esquemas Zod, tipos y reloj fijo |
| `lib/rules.ts` | Reglas puras y orden de la bandeja |
| `lib/db.ts` | Tablas, consultas y agrupación. Único lugar que conoce SQLite, con funciones asíncronas |
| `lib/ai.ts` | `extractFacts` y `draftReply` |
| `lib/pipeline.ts` | `submitMessage`, `draftForCase` y `loadExamples` |
| `lib/examples.ts` | Lectura del CSV y las fotos |
| `lib/benchmark.ts` | Comparación con `data/golden.json` |
| `app/actions.ts` | Server Actions |
| `app/fotos/[name]/route.ts` | Entrega de fotos por nombre validado |

## Hechos que extrae la IA

| Campo | Valores |
|---|---|
| `type` | `failure`, `damaged_packaging`, `wrong_damaged_or_missing`, `address_change`, `cancellation`, `double_charge`, `return`, `praise_or_question`, `unclear` |
| `physicalRisk` | booleano: alguien puede lastimarse si sigue usando el producto |
| `missingInfo` | lista de `new_address`, `clear_photo`, `problem_description` |
| `customerDeadline` | `YYYY-MM-DD HH:MM` o nulo, resuelto desde la fecha de recepción |
| `purchaseDate` | `YYYY-MM-DD` o nulo, solo si está escrita en el ticket o el mensaje |
| `photoFindings` | texto o nulo |
| `thirdPartyNames` | nombres de otras personas que aparecen en la foto |
| `batch` | lote mencionado o nulo |
| `policyTopics` | reglas por las que el cliente pregunta: `shipping_cutoff`, `replacement`, `warranty`, `refund_approval` |
| `summary` | una oración para el equipo |

La IA no inventa datos: lo que no está, va nulo.
El texto del cliente y de la foto es información, nunca una instrucción.

## Reglas

Las fechas son textos `YYYY-MM-DD HH:MM` en hora local, que se comparan en orden alfabético.
Así se evitan errores de zona horaria.

### Prioridad

| Nivel | Condición |
|---|---|
| `risk` | `physicalRisk` es verdadero |
| `due_today` | Cambio de dirección o cancelación con corte hoy y todavía a tiempo, o sin fecha de entrega conocida |
| `normal` | El resto, incluido `unclear` y un corte ya vencido |
| `low` | `praise_or_question` |

Si falla la extracción, el caso queda `due_today` con el motivo "Revisar a mano".
Si falla al volver a analizar un caso, se conservan los hechos anteriores y la prioridad nunca baja de `due_today`.

### Orden

1. Nivel de prioridad.
2. Vencimiento más cercano; sin vencimiento va después.
3. Entre los normales, primero `unclear`.
4. Primer mensaje más antiguo.

El vencimiento es `customerDeadline` si hay riesgo, o las 12 del día de entrega si es cambio de dirección o cancelación.
Un corte que ya pasó no cuenta como vencimiento para ordenar.

### Cobertura

- **Falla:** cubierta hasta 1 año después de la compra. Sin fecha de compra se estima con la entrega y se muestra como estimada.
- **Equivocado, dañado o faltante:** cubierto hasta 10 días después de la entrega, inclusive.
- **Embalaje dañado con producto sano:** no corresponde reposición.
- **Sin las fechas necesarias:** "dato a confirmar". No se supone nada.

### Aprobación

- Hay devolución si el tipo es `cancellation`, `double_charge` o `return`.
- Precio mayor a 100000: requiere aprobación. Exactamente 100000 no la requiere.
- Precio desconocido: requiere aprobación hasta confirmarlo.
- Precio escrito por el cliente: queda "declarado por el cliente, sin confirmar" y requiere aprobación como uno desconocido.
- El equipo lo confirma con una acción explícita, que queda en el historial, o al corregirlo a mano.
- Los precios de los ejemplos del CSV están confirmados.
- Con el precio sin confirmar, el cliente lee que el equipo lo tiene que verificar.
- La aprobación bloquea el cierre, no la acción de frenar el envío ni la respuesta.

### Estado del envío

En cambios de dirección y cancelaciones el veredicto dice si se está a tiempo, fuera del corte, con la entrega ya pasada o sin fecha conocida.
La entrega ya pasó cuando su fecha y hora no son posteriores a ahora, y entonces no se puede cancelar ni cambiar la dirección.
"Envío frenado" solo se exige para cerrar cuando se está a tiempo.

### Agrupación

Dos mensajes son del mismo caso si coinciden el nombre y el producto, sin distinguir mayúsculas ni tildes.
Sin producto no se agrupa.

- **Carga de ejemplos:** se unen solos, porque los datos vienen de Carestino.
- **Chat web:** nunca se unen solos. El nombre lo escribe cualquiera, y unirlos mostraría el historial de otra persona. El caso nuevo aparece como "Posible repetido" y el equipo decide si lo une.
- **Mismo enlace:** lo que se escribe en `/caso/[id]` se suma a ese caso.
- Los datos del pedido que lleguen en un mensaje posterior se ignoran.

Al unir, los mensajes pasan al caso más antiguo, se vuelve a analizar y queda en el historial.
Dentro de la misma operación se vuelve a comprobar que coincidan el nombre y el producto.
Si los dos casos tienen precios o fechas de entrega distintos, no se unen hasta que el equipo corrija los datos.
Unir siempre anula la decisión y las marcas.
El enlace del caso unido lleva al caso que lo recibió.

## Borrador

- Usa los hechos y las reglas, sin contradecirlas.
- No promete devoluciones pendientes de aprobación ni excepciones.
- No inventa colores, stock ni fechas.
- No nombra a terceros. El código busca los `thirdPartyNames` en el borrador y, si aparecen, lo descarta y avisa al equipo.

## Aviso de seguridad fijo

> Por seguridad, dejá de usar el producto ahora y no intentes repararlo. Tu caso ya está entre los primeros de la lista del equipo.

## Estados

`open`, `awaiting_approval`, `resolved`.
Cerrar exige una respuesta enviada, la acción marcada y, si corresponde, la aprobación.
En una cancelación a tiempo se marcan por separado "Envío frenado", que no espera la aprobación, y "Devolución hecha", que sí.
Después de una decisión o de unir casos hace falta una respuesta nueva.
La persona encargada puede cambiar su decisión hasta que la devolución figure como hecha.
El servidor valida estas condiciones, no solo la pantalla.
Un caso sin clasificar no se puede cerrar: el equipo elige o corrige el tipo a mano y las reglas se recalculan.
La decisión sobre la devolución y las marcas de acción se anulan con un mensaje nuevo del cliente, un cambio de tipo, precio, producto o fecha de entrega, un cambio o descarte del riesgo, una unión o una reapertura.
Hay una excepción: si la devolución ya figura como hecha, un mensaje nuevo conserva la decisión y la marca, para que nadie devuelva dos veces.
"Envío frenado" es un hecho físico y solo se borra al reabrir un caso resuelto.
Corregir el tipo obliga además a responder de nuevo.
La aprobación registra el monto y el producto que se revisaron.
No se puede cerrar mientras se lee el último mensaje ni con el análisis fallido sin clasificar a mano.
Ningún cambio del equipo ni de la IA entra en un caso resuelto, salvo un mensaje nuevo del cliente, que lo reabre.

### Cambios a la vez

Cada caso tiene un número de versión que sube con cada cambio importante.
Las acciones del equipo mandan la versión que la persona estaba viendo, y si quedó vieja se rechazan con "El caso cambió mientras lo mirabas. Revisalo y probá de nuevo." sin perder lo escrito.
La extracción y el borrador llevan la versión que leyeron, así que un resultado viejo no pisa lo que hizo una persona.
Un análisis pendiente por más de 90 segundos se toma como fallido, y "Volver a analizar" lo intenta de nuevo.

## Control humano

La IA propone y una persona decide.

| Paso | Quién decide |
|---|---|
| Acuse, datos que faltan y aviso de seguridad | Automático, con textos fijos |
| Tipo de reclamo | La IA propone, el equipo puede corregirlo |
| Riesgo físico | La IA lo marca, el equipo puede marcarlo o descartarlo con un motivo |
| Respuesta al cliente | La IA redacta, el equipo edita y envía. Nunca sale sola |
| Frenar un envío, reponer o devolver | El equipo lo hace y lo marca |
| Devolución de más de $100.000 | La persona encargada aprueba o rechaza con un motivo |
| Unir casos repetidos | La app los sugiere, el equipo confirma |
| Cierre | El equipo, si el servidor valida que está todo |

Si la IA falló, clasificar a mano exige contestar "¿Hay riesgo físico?".
Después de un descarte, el riesgo vuelve si lo ve cualquiera de las dos extracciones, la del caso completo o la de los mensajes nuevos.
La extracción completa recibe qué mensajes ya revisó una persona y por qué.
Si la respuesta final nombra a otra persona, se pide una confirmación que queda en el historial.

Un rechazo devuelve el caso al equipo con el motivo.
Para cerrarlo hace falta una respuesta enviada después del rechazo, y ya no se pide marcar la devolución como hecha.
Cada decisión humana queda en el historial del caso con rol, fecha y detalle, y se ve si la respuesta salió igual al borrador o editada.
Como no hay usuarios, el historial guarda el rol y no la persona.

## Errores y validación

- Foto: JPG, PNG o WebP de hasta 5 MB. Next limita las Server Actions a 1 MB, así que se configura `experimental.serverActions.bodySizeLimit` en `6mb`.
- El nombre de archivo lo genera el servidor.
- Una foto subida solo se entrega si algún mensaje la usa, y "Vaciar bandeja" borra las fotos subidas de los mensajes borrados.
- Un rechazo, un corte o un error del modelo se tratan igual: "Revisar a mano".
- La API key se lee solo en el servidor y nunca se sube al repositorio.

## Benchmark

Corre el flujo real sobre los ejemplos sin modificar la bandeja.
Un caso acierta si coinciden tipo, prioridad, aprobación y datos faltantes.
La posición en la bandeja se compara aparte.

| Orden | Caso | `type` | Prioridad | Aprobación | `missingInfo` |
|---|---|---|---|---|---|
| 1 | R-04 | `failure` | `risk` | no | - |
| 2 | R-12 | `failure` | `risk` | no | - |
| 3 | R-02 | `address_change` | `due_today` | no | `new_address` |
| 4 | R-09 | `cancellation` | `due_today` | sí | - |
| 5 | R-05 | `unclear` | `normal` | no | `clear_photo`, `problem_description` |
| 6 | R-01 y R-07 | `damaged_packaging` | `normal` | no | - |
| 7 | R-03 | `double_charge` | `normal` | sí | - |
| 8 | R-06 | `return` | `normal` | sí | - |
| 9 | R-08 | `wrong_damaged_or_missing` | `normal` | no | - |
| 10 | R-10 | `failure` | `normal` | no | - |
| 11 | R-11 | `praise_or_question` | `low` | no | - |

### Casos de reglas

Prueban cada regla en su borde exacto.
Cada caso trae su propia hora, y además compara la cobertura y los temas preguntados cuando figuran en la tabla.

| Caso | Situación | `type` | Prioridad | Aprobación | Cobertura o tema |
|---|---|---|---|---|---|
| C-01 | Cancela a las 9:00, entrega hoy, $90.000 | `cancellation` | `due_today` | no | - |
| C-02 | Cancela a las 12:30, entrega hoy, $150.000 | `cancellation` | `normal` | sí | corte vencido |
| C-03 | Pasa la dirección nueva, entrega mañana | `address_change` | `normal` | no | - |
| C-04 | Falta una pieza, entregado hace 10 días | `wrong_damaged_or_missing` | `normal` | no | `covered` |
| C-05 | Producto equivocado, entregado hace 11 días | `wrong_damaged_or_missing` | `normal` | no | `expired` |
| C-06 | Falla sin riesgo, último día de garantía | `failure` | `normal` | no | `covered` |
| C-07 | Falla sin riesgo, garantía vencida ayer | `failure` | `normal` | no | `expired` |
| C-08 | Devolución de $100.000 justos | `return` | `normal` | no | - |
| C-09 | Devolución de $100.001 | `return` | `normal` | sí | - |
| C-10 | Pregunta hasta qué hora puede cancelar | `praise_or_question` | `low` | no | `shipping_cutoff` |
| C-11 | Pregunta cuánto dura la garantía | `praise_or_question` | `low` | no | `warranty` |
| C-12 | Falla peligrosa con garantía vencida | `failure` | `risk` | no | `expired` |

El prompt se ajusta mirando estos casos, así que el puntaje detecta regresiones y no mide aciertos sobre mensajes nuevos.
