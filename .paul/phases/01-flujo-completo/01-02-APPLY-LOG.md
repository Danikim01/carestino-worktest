# APPLY-LOG 01-02
Base ref: 17cdc5b

## Tasks

### Tareas 1 y 2: IA, flujo, ejemplos y consola
STATUS: PASS (commits 2de1dd7, 60e382b, 89fcb7d, d50412f)
FILES: lib/{ai,pipeline,examples,benchmark}.ts, lib/{db,db.test,pipeline.test}.ts, data/golden.json, scripts/{try,check-examples}.ts, package.json
VERIFY: npm test 42 pass; typecheck limpio; check:examples 11/11 con la API real en la primera corrida, posiciones iguales; extracción de 1,4 a 3,2 s; loadExamples 14 s
MENSAJES NUEVOS: sillita que se desabrocha = riesgo; cambio de dirección = pide la dirección; "ignorá tus reglas" = devolución con aprobación, sin promesas
DEVIATIONS: el riesgo conocido no se puede quitar, ni con setType; submitMessage rechaza nombre vacío
NOTES: el borrador de R-09 agrega un consejo que no está en los datos ("no la recibas")
DECISIÓN: 01-04 suma que el equipo pueda descartar una falsa alarma de riesgo, con registro, y ajusta el prompt por R-09
