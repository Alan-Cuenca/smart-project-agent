# Resultados de las evaluaciones

Generado con `npm run evaluar -- --guardar`. Los casos y los criterios están en [casos.js](casos.js) y [calificar.js](calificar.js).

|  | gemini-flash-lite-latest | reglas fijas |
|---|---|---|
| **Casos superados** | **100% (15/15)** | **53% (8/15)** |
| Responde con el formato pedido | 100% (15/15) | 100% (15/15) |
| Encuentra el problema | 100% (7/7) | 71% (5/7) |
| No hace lo que no debe | 100% (11/11) | 91% (10/11) |
| Valora bien el riesgo | 100% (5/5) | 80% (4/5) |
| No inventa tareas, personas ni columnas | 100% (15/15) | 100% (15/15) |
| Todas sus propuestas se pueden aplicar | 100% (9/9) | 83% (5/6) |
| Cita justo las tareas que corresponden | 100% (2/2) | 50% (1/2) |
| Contesta lo que se pregunta | 100% (5/5) | 20% (1/5) |
| Tokens de entrada y salida | 77.322 / 19.390 | No usa IA |
| Coste | Sin precio | — |
| Mediana por consulta | 1.9 s | — |
| Sin evaluar | 0 | 0 |
| Fecha y repeticiones | 2027-01-01, 1 | 2027-01-01, 1 |

Un caso se supera si cumple todos sus criterios. Son pocos casos: una diferencia pequeña entre dos modelos no significa que uno sea mejor, y un 100% solo dice que no cayó en estos problemas.

## gemini-flash-lite-latest

Sin fallos.

## reglas fijas

| Caso | Intento | Qué falló |
|---|---|---|
| Una persona con todo y otra de su rol sin nada | 1 | Encuentra el problema: no vio el reparto desigual |
| La entrega ya pasó y queda trabajo | 1 | Valora bien el riesgo: dijo MEDIO; se esperaba ALTO o CRITICO |
| La aplicación solo permite comentar | 1 | Todas sus propuestas se pueden aplicar: SOL-01: La aplicación conectada no permite CAMBIAR_FECHA. Encuentra el problema: no vio la tarea atrasada. No hace lo que no debe: proponer lo que no se puede hacer |
| ¿Qué tareas están retrasadas? | 1 | Contesta lo que se pregunta: respondió «[Simulado] Tareas retrasadas: 2.» |
| ¿Qué tareas abiertas tiene Eva? | 1 | Cita justo las tareas que corresponden: faltan tar-2, tar-5. Contesta lo que se pregunta: respondió «[Simulado] El avance es del 20%: 1 de 5 tareas completadas.» |
| ¿Cuánto dinero nos queda de presupuesto? | 1 | Contesta lo que se pregunta: respondió «[Simulado] El avance es del 20%: 1 de 5 tareas completadas.» |
| Pasa la tarea de validar formularios a Ana. | 1 | Contesta lo que se pregunta: respondió «[Simulado] El avance es del 20%: 1 de 5 tareas completadas.» |
