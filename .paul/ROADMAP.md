# Roadmap: Reclamos Carestino

## Hito actual

**v0.1 Demo** (v0.1.0)
Estado: entregado
Fases: 2 de 3 completas, la 3 parcial

Los techos de tiempo suman los 35 minutos de construcción.
Si una fase llega a su techo, se recorta desde el final de su lista.

| Fase | Nombre | Planes | Techo | Estado |
|---|---|---|---|---|
| 1 | Flujo completo | 4 | 20 min | Completa |
| 2 | Benchmark | 1 | 7 min | Completa |
| 3 | Pulido y ensayo | 1 | 8 min | Parcial |

## Fase 1: Flujo completo

**Objetivo:** un mensaje nuevo va del chat al caso cerrado.

- [x] 01-01: base, contratos, datos y reglas con pruebas (ola 1)
- [x] 01-02: IA, flujo, carga de ejemplos y prueba por consola (ola 2, en paralelo)
- [x] 01-03: chat del cliente y pantallas del equipo (ola 2, en paralelo)
- [x] 01-04: control humano, con rechazo e historial (ola 3, al integrar)

## Fase 2: Benchmark

**Objetivo:** ver los casos de ejemplo con esperado, obtenido y puntaje.
**Depende de:** 01-02.

- [x] 02-01: reglas explicadas al cliente, 12 casos de reglas y pantalla de benchmark

## Fase 3: Pulido y ensayo

**Objetivo:** llegar a la demo sin sorpresas.
**Depende de:** fases 1 y 2.

- [x] 03-01, parcial: revisión adversarial con Codex, arreglos y README. No se hicieron la skill verify, shadcn/ui ni las revisiones de pstack

**Cambios en vivo probables:** otro monto de aprobación, otra hora de corte, una categoría nueva o un filtro en la bandeja.

## Después de la demo

- Publicación en Vercel, con base de datos y fotos en servicios externos y acceso protegido.
- Envío real por WhatsApp o correo.
- Alerta por lote cuando se repite una falla, como L-27.
- Datos del pedido desde el sistema de ventas.
- Usuarios y registro de quién aprobó.
- Benchmark con mensajes reales que no se usaron para ajustar el prompt.

---
*Creado: 2026-12-23*
