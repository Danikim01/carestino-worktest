# Revisión adversarial de Codex

Base: 63f39c1. Reproducidos en memoria: 1, 3, 5, 7, 8, 10, 11, 12, 15 y 16. Confirmados leyendo el código: 2, 4, 6, 9, 13 y 14.

| N.º | Hallazgo | Grupo de arreglo |
|---|---|---|
| 1 | Se puede cerrar mientras la IA analiza, y queda una devolución sin aprobar | QG-1 |
| 2 | Cambiar el precio y cerrar a la vez deja una devolución sin aprobar | QG-1 |
| 3 | Unir casos conserva el precio menor o una aprobación previa | QG-1 |
| 4 | Un mensaje posterior del cliente puede completar el precio | QG-1 |
| 5 | La aprobación sobrevive a un mensaje nuevo o a otro producto | QG-1 |
| 6 | Se aprueba o responde desde una pantalla desactualizada | QG-1 |
| 7 | La IA pisa una corrección humana | QG-1 |
| 8 | Un riesgo nuevo queda tapado por un descarte anterior | QG-2 |
| 9 | Un descarte viejo borra el riesgo de un caso unido | QG-2 |
| 10 | Si falla la IA, el equipo no puede marcar un riesgo | QG-2 |
| 11 | Se pueden unir casos de productos distintos | QG-1 |
| 12 | Una acción genérica cuenta como devolución hecha | QG-1 |
| 13 | Vaciar la bandeja no borra las fotos | QG-3 |
| 14 | El filtro de nombres de terceros no revisa la respuesta final | QG-3 |
| 15 | Una entrega ya pasada figura como cancelable a tiempo | QG-3 |
| 16 | El precio declarado por el cliente evita la aprobación (hallazgo propio) | QG-1 |
