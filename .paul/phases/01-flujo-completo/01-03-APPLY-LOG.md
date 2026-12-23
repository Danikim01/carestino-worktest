# APPLY-LOG 01-03
Base ref: 17cdc5b

## Tasks

### Tareas 1 y 2: chat del cliente y pantallas del equipo
STATUS: PASS con el stub (commits da75d83, f4329b3), integrado en 2b989cf
VERIFY: seis recorridos con Playwright; después de integrar, 51 pruebas, typecheck y build en verde
PENDIENTE: ejemplos, borradores y AC-2 con la IA real en el navegador
NOTES: agent-browser no está instalado; se usó Playwright en caché.
HALLAZGO: agrupar por nombre y producto en el chat web expone el historial de otra persona. Corregido en SPEC y asignado a 01-04 (AC-5).
