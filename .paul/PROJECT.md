# PRD: Reclamos Carestino

## Qué es

Una app web local donde un cliente cuenta su problema, la IA lo entiende, las reglas del negocio lo ordenan y el equipo de atención lo resuelve.
Incluye un benchmark de los 12 mensajes de ejemplo.

## Valor central

El equipo atiende primero lo que no puede esperar, y ningún cliente queda sin saber qué pasa con su mensaje.

## Problema

- Entran unos 60 mensajes por día y los contestan dos personas, por orden de llegada.
- Hay casos urgentes que se leen tarde.
- Los clientes no saben si alguien los leyó y vuelven a escribir.

## Usuarios

- **Cliente:** escribe con sus palabras y quiere saber qué va a pasar.
- **Equipo de atención:** dos personas que necesitan saber por dónde empezar.
- **Persona encargada:** aprueba las devoluciones de más de $100.000.

## Requisitos

### Imprescindibles

- [ ] R1: chat en la web con nombre, mensaje, foto opcional y datos opcionales del pedido.
- [ ] R1b: el cliente puede responder en el mismo chat con lo que falta, y se suma a su caso.
- [ ] R2: el mensaje se guarda siempre, antes de llamar a la IA.
- [ ] R3: el cliente ve al instante un acuse con lo que entendimos, el plazo de respuesta y los datos que faltan.
- [ ] R4: si hay riesgo físico, el cliente ve al instante un aviso fijo que no redacta la IA.
- [ ] R5: la IA lee texto y foto, y extrae hechos. El código decide prioridad, plazos, garantía y aprobación.
- [ ] R6: la bandeja ordena los casos y explica el motivo de cada prioridad.
- [ ] R7: el equipo edita y envía la respuesta, marca la acción hecha y cierra el caso.
- [ ] R8: una devolución de más de $100.000 no se cierra sin aprobación. Hasta $100.000 inclusive la resuelve el equipo.
- [ ] R9: los mensajes del mismo cliente por el mismo producto se unen en un caso. En el chat web lo confirma el equipo, para no mostrar el historial de otra persona.
- [ ] R10: funciona con los 12 mensajes de ejemplo y con mensajes nuevos.
- [ ] R11: benchmark de esperado contra obtenido, con puntaje.
- [ ] R12: ninguna respuesta de fondo ni devolución sale sin que una persona la decida, y cada decisión queda registrada.
- [ ] R14: el cliente entiende las cuatro reglas del negocio: están a la vista, se explican aplicadas a su caso y el chat contesta si pregunta por ellas.
- [ ] R13: la persona encargada puede aprobar o rechazar una devolución con un motivo.

### Fuera de alcance

- Usuarios y contraseñas: la consigna no los pide. El rol se elige con un selector.
- Envío real por correo o WhatsApp: la respuesta se ve en la página del caso.
- Chatbot de respuesta libre: en el chat solo aparecen el acuse, el aviso de seguridad, los datos que faltan y la respuesta aprobada por el equipo.
- Integraciones con pagos, envíos o stock: las acciones se marcan a mano.
- Puntaje automático de la redacción de las respuestas.
- Publicación en internet.
- RAG: tendría sentido con manuales, catálogo o miles de casos resueltos.

## Reglas del negocio

1. Los envíos del día salen a las 14. Hasta las 12 se puede cambiar la dirección o cancelar.
2. Lo faltante, equivocado o dañado se repone sin cargo si avisan dentro de los 10 días de la entrega.
3. Las fallas tienen garantía por 1 año desde la compra.
4. Las devoluciones de más de $100.000 las aprueba la persona encargada.

## Decisiones

| Decisión | Motivo |
|---|---|
| La IA extrae y el código decide | El orden se puede explicar, probar y cambiar en vivo |
| El filtro de calidad pide datos, nunca bloquea | Un caso peligroso puede venir mal escrito |
| Toda salida de plata cuenta como devolución | Incluye cobros duplicados y cancelaciones. Conviene confirmarlo con Carestino |
| Frenar un envío no espera la aprobación | El corte es a las 12 y la devolución puede resolverse después |
| Insistir o gritar no sube la prioridad | El orden sigue el riesgo y los plazos |
| Lo que no se entiende va primero entre los normales | Puede esconder un riesgo |
| Plazo prometido: antes de las 12 si es riesgo o vence hoy, hoy para el resto | La consigna no define ninguno |
| El cliente usa un chat y no un formulario | Es más natural y permite completar datos en el mismo lugar |
| Sin RAG | Las cuatro reglas y los datos del caso entran completos en el prompt. Buscar fragmentos solo agrega la chance de omitir una regla |
| Reloj fijo en 2027-03-10 09:00 | Es la fecha del caso |

## Aceptación final

La demo está lista cuando estos cuatro puntos de la consigna se comprueban en el navegador con la IA real.

| Punto de la consigna | Cómo se comprueba |
|---|---|
| El cliente cuenta su problema y sabe qué va a pasar | Escribe en el chat y ve qué entendimos, cuándo le respondemos y qué dato falta |
| La IA clasifica y propone una respuesta | El detalle del caso muestra tipo, hechos y borrador editable |
| El equipo sabe por dónde empezar y resuelve | La bandeja abre con R-04 y R-12, y un caso se lleva hasta el cierre |
| Anda con los 12 mensajes y con uno nuevo | Benchmark completo y un mensaje nuevo escrito en el momento |

## Criterios de éxito

| Métrica | Objetivo |
|---|---|
| Benchmark de ejemplos | 11 de 11 casos correctos (12 mensajes, con R-01 y R-07 unidos) |
| Benchmark de reglas | 12 de 12 casos correctos |
| Riesgo físico detectado | R-04 y R-12, sin excepción |
| Mensaje nuevo en vivo | Recorre todo el flujo sin tocar código |
| Falla de la IA | El mensaje queda guardado y visible como "Revisar a mano" |

## Stack

| Capa | Tecnología |
|---|---|
| App | Next.js (App Router) y TypeScript |
| Datos | SQLite con `node:sqlite`, incluido en Node 22 |
| IA | `@anthropic-ai/sdk`, modelo `claude-opus-5-6`, salida estructurada con Zod |
| Interfaz | shadcn/ui con Tailwind, desde la fase 3 |
| Pruebas | `node --test` |

El spec técnico está en [SPEC.md](SPEC.md).

---
*Creado: 2026-12-23*
