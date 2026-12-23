# Reclamos Carestino

App para atender reclamos de una tienda de productos para bebés.
El cliente cuenta su problema en un chat, la IA lo entiende, el código aplica las reglas del negocio y una persona decide.

Es un caso práctico de una hora.
Los clientes, los pedidos, las reglas y las fotos son inventados.

## Qué resuelve

Entran unos 60 mensajes por día y los contestan dos personas, por orden de llegada.
Lo urgente se lee tarde y los clientes no saben si alguien los leyó.

- **El cliente** ve en segundos qué se entendió, qué regla aplica, qué dato falta y cuándo le responden.
- **El equipo** ve los casos ordenados por urgencia, con el motivo, y resuelve cada uno hasta cerrarlo.
- **La persona encargada** aprueba o rechaza las devoluciones de más de $100.000.

Un ejemplo es R-04: un mensaje alegre pregunta si "es normal que la correa quede así".
La foto muestra la correa de la butaca rota, y la familia viaja hoy a las 12.
La app lo pone primero.

## Cómo levantarlo

Necesitás Node 22.18 o posterior y una API key de Anthropic.

```bash
git clone https://github.com/Danikim01/carestino-worktest.git
cd carestino-worktest
npm install
cp .env.example .env
```

Completá `ANTHROPIC_API_KEY` en `.env` y arrancá:

```bash
npm run dev
```

1. Abrí http://localhost:3000/equipo y tocá **Cargar los 12 ejemplos**. Tarda unos 15 segundos.
2. Abrí http://localhost:3000 para escribir como cliente.
3. Abrí http://localhost:3000/benchmark para comparar lo esperado con lo obtenido.

La base se crea sola en `data/app.db`.
El reloj está fijo en el miércoles 10 de marzo de 2027 a las 9:00, que es el momento del caso.

| Comando | Para qué |
|---|---|
| `npm test` | Pruebas automáticas, sin usar la API |
| `npm run typecheck` | Revisión de tipos |
| `npm run check:examples` | Benchmark por consola, con la API real |
| `npm run try -- "mensaje" foto.jpg` | Ver hechos, reglas y borrador de un mensaje, sin guardarlo |

## Arquitectura

```mermaid
flowchart LR
  A[Chat del cliente] --> B[(SQLite)]
  B --> C[IA: extrae hechos<br/>de texto y foto]
  C --> D[Código: prioridad,<br/>plazos y aprobación]
  D --> E[Acuse al cliente]
  D --> F[IA: redacta<br/>un borrador]
  F --> G[Equipo: edita,<br/>envía y cierra]
  G --> A
  H[Persona encargada] --> G
```

El mensaje se guarda antes de llamar a la IA.
Si la IA falla, el caso queda como "Revisar a mano" y no se pierde.

| Archivo | Responsabilidad |
|---|---|
| `lib/rules.ts` | Reglas del negocio y orden de la bandeja |
| `lib/ai.ts` | Las dos llamadas a la IA |
| `lib/pipeline.ts` | El flujo de un mensaje |
| `lib/explain.ts` | La regla explicada al cliente |
| `lib/db.ts` | Datos, historial y condiciones de cierre |
| `app/` | Chat, bandeja del equipo y benchmark |

Usa Next.js, TypeScript, el SQLite incluido en Node, Zod y Claude Opus 5.6.

## Quién decide qué

| Paso | Quién |
|---|---|
| Acuse, datos que faltan y aviso de seguridad | Automático, con textos fijos |
| Tipo de reclamo y riesgo físico | La IA propone, el equipo corrige |
| Respuesta al cliente | La IA redacta, el equipo edita y envía |
| Frenar un envío, reponer o devolver | El equipo |
| Devolución de más de $100.000 o con precio sin confirmar | La persona encargada |

Cada decisión queda en el historial del caso.

## Decisiones y sus costos

| Decisión | Por qué | Qué se resigna |
|---|---|---|
| La IA extrae hechos y el código decide | El orden se puede explicar, probar y cambiar en un solo lugar | Un tipo de reclamo nuevo requiere tocar código |
| Dos llamadas a la IA por mensaje | El borrador conoce el resultado de las reglas y no confirma una garantía vencida | Más costo que una sola llamada |
| El chat no conversa libremente | No puede prometer algo que nadie aprobó | Se siente menos natural |
| El aviso de seguridad sale sin revisión | Una falsa alarma cuesta poco y un aviso tarde puede costar mucho | Alguna alerta de más, que el equipo puede descartar |
| Gritar o insistir no sube la prioridad | Mandan el riesgo y los plazos | Un cliente enojado puede esperar más |
| Los casos repetidos se sugieren y no se unen solos | Cualquiera puede escribir el nombre de otra persona y ver su historial | Un paso más para el equipo |
| El precio que escribe el cliente queda sin confirmar | De ese precio depende la aprobación | Otro paso más para el equipo |
| Sin RAG | Las cuatro reglas y el caso entran completos en el prompt | Habría que sumarlo con manuales o catálogo |
| SQLite en un archivo local | No hay nada que instalar | No sirve así para varios servidores |

**Interpretación de una regla:** "devoluciones" incluye cancelaciones y cobros duplicados, porque en los tres casos sale plata.
Conviene confirmarlo con Carestino.

## Cómo se probó

- **107 pruebas automáticas** de reglas, datos y flujo.
- **Benchmark con la IA real:** 11 de 11 casos de ejemplo y 12 de 12 casos en el borde de cada regla. Son 11 porque R-01 y R-07 son de la misma clienta.
- **Revisión adversarial con Codex:** encontró 15 problemas y sumamos uno. Están corregidos en el [PR #1](https://github.com/Danikim01/carestino-worktest/pull/1).

El benchmark detecta si un cambio rompe algo.
No mide el acierto con mensajes nuevos, porque el prompt se escribió conociendo los ejemplos.

## Qué quedó afuera

- **Usuarios y contraseñas:** el rol se elige con un selector y cualquiera puede cambiarlo. No hay que publicar la app así.
- **Envío real por WhatsApp o correo:** la respuesta se ve en el enlace del caso.
- **Conexión con pagos y envíos:** las acciones se marcan a mano.

## Qué seguiría

1. Tomar el precio y las fechas del sistema de ventas, para no depender de lo que escribe el cliente.
2. Usuarios reales, para saber qué persona aprobó.
3. Alerta por lote cuando una falla se repite, como el lote L-27 de R-12.
4. Medir con mensajes reales que no se hayan usado para armar el prompt.

El PRD, el spec y los planes de trabajo están en [`.paul/`](.paul/PROJECT.md).
