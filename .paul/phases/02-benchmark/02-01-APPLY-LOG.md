# APPLY-LOG 02-01
Base ref: 3fd35b7

## Tasks

### Tareas 1 y 2: reglas para el cliente y benchmark
STATUS: PASS (commits 95e3e1c, 2b14e05, 3940ec9)
FILES: lib/{domain,rules,explain,ai,benchmark}.ts y pruebas, app/{customer-view.ts,caso/chat.tsx,globals.css,benchmark/}, data/golden-rules.json, scripts/check-examples.ts
VERIFY: 62 pruebas, typecheck y build en verde; ejemplos 11/11 y reglas 12/12 en dos corridas con la API real, sin ajustar el prompt entre corridas; recorridos en navegador en verde
DEVIATIONS: explicación en lib/explain.ts; las constantes son un objeto LIMITS
NOTES: posible conflicto en lib/db.test.ts con 01-04. La explicación de la regla desaparece cuando el equipo responde. El build avisa por acceso dinámico a archivos en lib/pipeline.ts:42.
