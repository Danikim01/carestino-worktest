# APPLY-LOG 01-01
Started: 2026-12-23 15:39:01
Base ref: 7d8c806

Decisión: el quality gate corre una sola vez, al integrar 01-01, 01-02 y 01-03, porque los tres forman un único flujo.

## Tasks

### Task 1: base del proyecto
STATUS: PASS (commit 4ef7221)
FILES: app/globals.css, app/layout.tsx, app/page.tsx, next.config.ts, package.json, package-lock.json, tsconfig.json, data/mensajes.csv, data/fotos/R-{04,05,08,10}.jpg
VERIFY: typecheck, build y test con exit 0 (0 tests); 12 registros en el CSV; import "./x.ts" funciona en Node y Next
DEVIATIONS: none
NOTES: columnas id,recibido,cliente,producto,precio,entrega,mensaje,foto. Type stripping no admite enums ni parameter properties y exige `import type`. /equipo y /benchmark dan 404 hasta crearse. La interfaz no se miró en navegador.

### Task 2: contratos y reglas
STATUS: PASS (commit 5de1aa1)
FILES: lib/domain.ts, lib/rules.ts, lib/rules.test.ts
VERIFY: npm test 11 pass; typecheck exit 0
DEVIATIONS: none
NOTES: exporta TYPE_LABELS, PRIORITY_LABELS, MISSING_INFO_LABELS. Un corte vencido deja dueAt en null. El riesgo pisa la acción de cualquier tipo. Con facts null, needsApproval es false y una devolución sin clasificar podría cerrarse.
DECISIÓN: un caso sin hechos no se cierra; el equipo puede fijar o corregir el tipo a mano, y eso recalcula las reglas y anula una aprobación previa.

### Task 3: datos
STATUS: PASS (commit 3c93251)
FILES: lib/db.ts, lib/db.test.ts, lib/pipeline.ts (stub)
VERIFY: npm test 27 pass; typecheck y build exit 0
DEVIATIONS: none
NOTES: updateOrder reemplaza los tres campos y conserva el borrador. saveFacts(null) borra los hechos previos. El stub valida tipo y 5 MB de la foto. saveDraft no rechaza un borrador viejo que llega tarde.
DECISIÓN: 01-02 puede tocar lib/db.ts para (a) conservar los hechos previos si falla un reanálisis, con prioridad mínima due_today, y (b) descartar borradores viejos.
DECISIÓN: 01-02 adelanta data/golden.json y lib/benchmark.ts, porque la verificación de los ejemplos usa la misma comparación. La fase 2 queda con la pantalla y el ajuste del prompt.
DECISIÓN: 01-02 corre en el worktree principal, que tiene la API key. 01-03 corre en un worktree aislado.
