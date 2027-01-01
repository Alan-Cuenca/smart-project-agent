# Smart Project Agent

Agente que audita proyectos, detecta retrasos y problemas de carga, y propone cambios que una persona aprueba. No depende de una aplicación concreta: cada herramienta de gestión se conecta mediante un **conector**.

## Arquitectura

```
Conector (Trello, Jira, GitHub o GitLab Issues, demo) -> Modelo común + código -> Ejecutor -> Revisor -> Aprobador -> Validación -> Postgres -> Correo
                                                                                   |
Conector <- Relectura del tablero <- Aprobación con sesión iniciada <--------------+
```

- **La IA propone y el código valida.** Una propuesta con tareas, personas, columnas o fechas inválidas se descarta.
- **Sin tareas abiertas no se consulta a la IA.**
- **Nada cambia sin aprobación.** Al aprobar, se relee el tablero y se aplica solo ese cambio.

```
src/
├── core/           # Modelo común, métricas, acciones, decisiones y proyectos
├── auth/           # Contraseñas y sesiones
├── rutas/          # API y archivos de la interfaz
├── connectors/     # Un archivo por aplicación, más el registro
├── codigo/         # Actividad del repositorio (commits, ramas y PR)
├── agents/         # Ejecutor, Revisor y Aprobador (Gemini, Claude u OpenAI) y su versión simulada
├── workflows/      # Auditoría, informes y tareas programadas
├── db/             # Postgres: proyectos, auditorías, acciones, usuarios e historial
├── notifications/  # Correo
└── app.js          # Servidor
web/                # Interfaz (React + Vite)
evaluaciones/       # Casos ficticios que miden la calidad de la IA
```

## Inicio rápido

Solo necesitas [Docker](https://docs.docker.com/get-started/get-docker/).

```bash
git clone https://github.com/Alan-Cuenca/smart-project-agent.git
cd smart-project-agent
docker compose up -d --build
docker compose exec app node usuario.js tu@correo.com   # Crea tu usuario; pide la contraseña sin mostrarla
```

Abre <http://localhost:3000>, inicia sesión y elige **Conectar proyecto → Datos de demostración**. No hace falta ninguna credencial: el proyecto y sus agentes son simulados.

El primer usuario es administrador. Para añadir más, repite el último comando con otro correo.

| Para… | Comando |
|---|---|
| Aplicar cambios de `.env` | `docker compose up -d` |
| Actualizar tras un `git pull` | `docker compose up -d --build` |
| Ver qué ocurre | `docker compose logs -f app` |
| Detenerlo, conservando los datos | `docker compose down` |
| Borrar también todos los datos | `docker compose down -v` |

Si el puerto 3000 está ocupado, pon otro en `PORT` dentro de `.env`.

## Configurarlo a tu gusto

Copia `.env.example` a `.env`, completa solo lo que vayas a usar y ejecuta `docker compose up -d`.

**Aplicaciones.** Puedes usar varias a la vez; cada proyecto elige la suya al conectarlo.

| Aplicación | Variables |
|---|---|
| Trello | `TRELLO_API_KEY`, `TRELLO_TOKEN` |
| GitHub Issues | `GITHUB_TOKEN` |
| GitLab Issues | `GITLAB_TOKEN` y, si es tu propia instalación, `GITLAB_URL` |
| Jira Cloud | `JIRA_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN` |

**IA de los agentes.** Se usa una para todos los proyectos. Si configuras varias, elige con `IA_PROVEEDOR`.

| `IA_PROVEEDOR` | Variables |
|---|---|
| `gemini` | `GEMINI_API_KEY`, `GEMINI_MODEL` |
| `claude` | `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` |
| `openai` | `OPENAI_API_KEY`, `OPENAI_MODEL` y, para servicios compatibles como Ollama, `OPENAI_BASE_URL` |

Si el modelo elegido falla, tarda demasiado o agota su cuota, se prueban los de `IA_RESPALDOS`, en orden: `gemini-flash-latest, claude:claude-haiku-5-5`. Con Gemini ya hay varios por defecto, porque su plan gratuito limita las peticiones de cada modelo. Los datos del proyecto solo se envían a otro proveedor si lo nombras ahí.

Sin IA puedes conectar proyectos y ver su resumen, su código y sus informes, pero no auditarlos ni hacer preguntas.

**Correo.** Opcional: las variables `SMTP_*` permiten avisar al gestor de las propuestas y enviarle el informe semanal. Con Gmail hace falta una [contraseña de aplicación](https://support.google.com/accounts/answer/185833). Define `APP_BASE_URL` con la dirección pública de la aplicación para que los enlaces funcionen desde otros equipos.

**Modo simulación.** Permite probar todo el proceso sin riesgo: al aprobar se lee el tablero y se comprueba el cambio, pero no se envía. Se activa por proyecto en **Ajustes** o, para todo el servidor, con `MODO_SIMULACION=true`. Funciona igual con todas las aplicaciones.

La pantalla **Conectar proyecto** indica qué falta por configurar.

## Publicarlo en internet

[DEPLOY.md](DEPLOY.md) explica cómo hacerlo gratis con Supabase, Render y GitHub Actions, o en tu propio servidor.

## Ejecutarlo con Node

Para desarrollar, o si prefieres no usar Docker para la aplicación. Requiere Node.js 22.13 o superior y una base Postgres.

```bash
npm install
npm run demo                       # Auditoría de ejemplo en la consola: sin base, credenciales ni IA
npm test                           # Usa una base integrada

cp .env.example .env
docker compose up -d db            # O indica tu propio Postgres en DATABASE_URL
npm run usuario -- tu@correo.com
npm start                          # Compila la interfaz y abre http://localhost:3000
```

Las tablas se crean y actualizan solas al iniciar. Para repetir las pruebas contra un Postgres real, define `TEST_DATABASE_URL`; cada una usa un esquema propio y lo borra al terminar.

Con **Supabase**, copia en `DATABASE_URL` la cadena de conexión *Session pooler* y en `DATABASE_CA` su certificado, que se descarga en los ajustes de la base. Las tablas quedan cerradas a la API pública de Supabase.

Si la base está vacía, se importa como primer proyecto la configuración de la versión anterior: el archivo `project.config.json` o, también con Docker, la variable `PROJECT_CONFIG_JSON` con su contenido.

## Interfaz

- **Proyectos:** todos los tableros conectados, con su avance y riesgo.
- **Planes:** describe un proyecto y el agente propone sus fases, tareas, responsables y fechas. En el cronograma puedes editarlo a mano o pedirle cambios al agente, que te enseña qué modificaría antes de aplicarlo. Al terminar, apruébalo y crea su tablero en Trello: una lista por fase y una tarjeta por tarea, con sus fechas y responsables. Si se corta a medias, continúa sin duplicar nada. El tablero queda conectado como proyecto. Cada persona ve solo sus planes; los administradores, todos.
- **Conectar proyecto:** elige la aplicación y el tablero, revisa qué significa cada columna y crea el proyecto. Nada se guarda hasta el último paso.
- **Resumen:** datos actuales del tablero y diagnóstico de la última auditoría.
- **Código:** actividad de GitHub o GitLab y discrepancias con el tablero.
- **Informes:** burndown y reporte de cada sprint o del proyecto completo.
- **Agente:** responde preguntas sobre el proyecto.
- **Aprobaciones:** valor anterior y propuesto. Puedes aprobar, ajustar o rechazar.
- **Historial y Ajustes:** quién decidió qué; datos del proyecto y estados de sus columnas.
- **Consumo:** consultas a la IA, tokens, tiempo y coste de los últimos 30 días, por uso y modelo. Solo para administradores.

Para desarrollarla, ejecuta `npm run dev` y `npm run dev:web` en dos consolas y abre `http://localhost:5173`.

## Estados de las columnas

Cada columna corresponde a `pendiente`, `en_curso`, `en_revision` o `hecho`. El sistema lo sugiere por el nombre y se corrige en **Ajustes**. Si tus columnas son fases ("Fase 1: Diseño"), usa «Depende de cada tarea» (`por_tarea`): sus tareas cuentan como pendientes hasta que se marquen como completadas en el tablero.

## Plazo, equipo y alertas

En **Ajustes**, el gestor puede configurar cada proyecto, sea cual sea su aplicación. Todo es opcional:

- **Fecha de entrega:** ninguna propuesta puede fijar una fecha posterior.
- **Zona horaria:** decide a qué día pertenece cada fecha. Si está vacía, se usa la del servidor.
- **Equipo:** rol de cada persona, si recibe tareas y con qué usuarios o correos firma sus commits. Nunca se propone asignar una tarea a quien no las recibe. El rol se envía a la IA; esos correos, no.

Las alertas se calculan con reglas fijas, sin IA, y cada una se puede desactivar:

| Severidad | Alerta |
|---|---|
| Crítica | La fecha de entrega pasó y quedan tareas |
| Alta | Tareas vencidas · tareas que vencen después de la entrega · CI fallido en la rama principal |
| Media | Tareas que vencen pronto (48 horas) · sin responsable · asignadas a quien no recibe tareas · repositorio sin commits (3 días) · funciones nuevas (`feat:`) durante una fase de pruebas |
| Información | Personas sin rol · una persona reúne el 70% de los commits |

La fase de pruebas se reconoce por el nombre de la primera columna de tipo fase con tareas abiertas (pruebas, validación, integración, despliegue, cierre o capacitación). Las alertas del código necesitan un repositorio; la de CI, permiso para leer Actions en GitHub o los *pipelines* en GitLab.

## Seguimiento del plan

Los proyectos creados desde un plan tienen la pestaña **Plan**: compara cada tarea con lo aprobado y estima cuándo terminará todo.

- Parte de las fechas del tablero, así que respeta lo que cambies a mano. Del plan toma las dependencias, el calendario y la dedicación de cada persona.
- El tablero no dice cuánto falta en una tarea atrasada: se supone la mitad de su duración y el gestor puede corregirlo.
- Propone fechas nuevas solo para lo que no llega; nunca adelanta tareas. El gestor las revisa y, al aplicarlas, se mueven en Trello. Si se corta, al repetir solo se mueve lo que falta.
- Si no cabe en el plazo, hay que aceptar mover la entrega o reducir el trabajo en el tablero.
- Las tarjetas añadidas después no están en el plan y no se mueven.

Las fechas las calcula el código, no la IA. El informe semanal y el agente conversacional también cuentan cómo va el plan.

## Tareas programadas

Cada proyecto tiene tres, en su zona horaria. Se cambian o desactivan en **Ajustes**, donde también se ve el resultado de la última vez.

| Tarea | Por defecto | Correo |
|---|---|---|
| Auditoría | Lunes a viernes, 08:00 | Al gestor, solo si hay propuestas o alertas altas o críticas |
| Informe semanal | Viernes, 17:00 | Al gestor: avance, alertas, próximas entregas y equipo. No usa la IA |
| Pendientes del equipo | Desactivada; lunes, 08:00 | A cada persona, solo sus tareas abiertas. No usa la IA ni se envía en modo simulación |

- La auditoría usa la IA y sustituye las propuestas sin decidir de la anterior.
- Si el servidor estaba apagado a esa hora, la tarea se hace al encenderlo ese mismo día.
- Si falla, se reintenta a los 20 minutos, hasta tres veces en total. Un correo de auditoría que falla no se reintenta.
- Sin IA no se audita y sin correo no se envían el informe ni los pendientes. Ajustes lo avisa.

El servidor las ejecuta mientras esté encendido. Si se apaga cuando nadie lo usa, otro programa puede encargarse con la misma base de datos:

```bash
node tareas.js            # Lo que toque y no se haya hecho hoy; se puede repetir, por ejemplo cada 15 minutos
node tareas.js diaria     # Audita ahora todos los proyectos que tengan activa la auditoría
node tareas.js semanal    # Envía ahora el informe
node tareas.js equipo     # Envía ahora los pendientes a quien no los recibió hoy
```

Con Docker, `docker compose exec app node tareas.js`. La base registra lo hecho cada día, así que la primera forma no repite lo que ya hizo el servidor. Para que el servidor no las ejecute, define `TAREAS_PROGRAMADAS=no`.

## Correos al equipo

En la pestaña **Equipo** de un proyecto, el gestor lee el correo de cada persona, elige a quién escribir y lo envía. Hay dos: todas sus tareas con el detalle, para empezar, o lo que le queda pendiente, por urgencia.

- Cada persona recibe solo sus tareas abiertas. Las respuestas llegan al gestor.
- Los correos salen del plan o se escriben en **Ajustes**. Solo los ve quien gestiona el proyecto y nunca se envían a la IA.
- Quien no tiene cuenta en el tablero recibe las tareas que le dio el plan.
- Si las tareas cambian mientras se revisan, no se envía nada hasta revisarlas otra vez. Repetir un envío que falló a medias solo escribe a quien no lo recibió.
- El aviso semanal de pendientes se activa en **Ajustes**.

## GitHub

GitHub cumple dos funciones independientes:

**1. Comparar el tablero con el código.** Basta con indicar el repositorio en el proyecto. Se leen los commits de las últimas 4 semanas, las ramas y los PR, y se detectan con reglas fijas:

| Discrepancia | Cuándo aparece |
|---|---|
| Hecha sin fusionar | La tarea está hecha y su PR sigue abierto |
| Fusionada sin cerrar | Su PR se fusionó y la tarea sigue abierta |
| Pendiente con código | La tarea está pendiente y ya tiene commits o un PR |
| Sin movimiento | Está en curso o en revisión y nada cambia desde hace 14 días |
| PR estancado | Un PR lleva 7 días abierto sin cambios |
| PR sin tarea, Issue sin tarea | No corresponde a ninguna tarea del tablero |

Para relacionar una tarea con su código, incluye el enlace de la tarjeta de Trello en el PR o el commit, adjunta el PR a la tarjeta o, si usas Issues, menciona su número (`#12`) o ponlo en la rama (`feat/12-titulo`). Si un PR no menciona ninguna, se compara su nombre con el de las tareas y la relación se marca como probable.

**2. Usar las Issues como tareas.** Al conectar un proyecto, elige «GitHub Issues» en lugar de Trello. Las etiquetas como `in progress` o `review` hacen de columnas y la fecha límite sale del hito, por lo que no se puede cambiar desde aquí. Las Issues cerradas como «no planificada» o «duplicada» no cuentan.

`GITHUB_TOKEN` es opcional para comparar con repositorios públicos, aunque sin él GitHub solo admite 60 peticiones por hora. Es obligatorio para los privados y para usar Issues; `.env.example` indica los permisos.

## GitLab

Funciona igual que GitHub: compara el código con el tablero y permite usar las Issues como tareas. Diferencias:

- Sus *merge requests* aparecen como MR.
- Las Issues tienen fecha límite propia, así que se puede cambiar desde aquí.
- El plan gratuito admite un responsable por Issue. Si se aprueban varios, la propuesta queda como fallida con el motivo.
- Con una instalación propia, indica su dirección en `GITLAB_URL`. El token solo se envía a esa dirección.

Las Issues necesitan `GITLAB_TOKEN`; para comparar con un proyecto público basta con su enlace.

## Jira

Lee las tareas de un proyecto de Jira Cloud con `JIRA_URL`, `JIRA_EMAIL` y `JIRA_API_TOKEN`. Los cambios quedan a nombre de esa cuenta y con sus permisos.

- Los estados de Jira hacen de columnas y su categoría indica si la tarea está pendiente, en curso o hecha.
- Las épicas no cuentan, porque agrupan otras tareas. Tampoco lo cerrado sin hacer («Won't do», «Duplicate»).
- Al mover una tarea se respeta el flujo del proyecto. Si no permite el cambio, la propuesta queda como fallida e indica los estados posibles.
- Para relacionar el código, incluye la clave (`ABC-12`) en la rama, el commit o el PR.

No es compatible con Jira Server ni Data Center. Los proyectos de más de 2000 tareas no se analizan, tampoco en GitHub o GitLab.

## Informes y sprints

Un sprint tiene un nombre, unas fechas y una forma de elegir sus tareas: las que vencen en esas fechas, las de una columna, las de una etiqueta o todas. Las cifras se calculan con datos actuales y sin IA; el resumen escrito es opcional y lo redacta el agente. «Imprimir o guardar PDF» genera una versión para entregar.

La fecha de cierre de cada tarea sale del historial de Trello o de la propia tarea en Jira, GitHub y GitLab, así que el burndown funciona también con proyectos anteriores. Lo que se cierra después del sprint cuenta como pendiente en él. Si eliges las tareas por fecha y cambias la fecha de una, puede salir del sprint.

## Agente conversacional

Responde con el tablero, la actividad de código, los sprints y la última auditoría. No puede modificar nada. Cada usuario ve solo su conversación y puede hacer 20 consultas cada 10 minutos.

Para responder, se envían a la IA configurada los datos del proyecto: nombres de tareas y personas, descripciones recortadas, discrepancias y decisiones. No se envían los correos de los usuarios de esta aplicación.

## Evaluaciones de la IA

`npm test` simula la IA: comprueba el código, no si las respuestas son buenas. Para eso están las evaluaciones: 9 auditorías y 6 preguntas sobre proyectos ficticios con problemas conocidos, calificadas con reglas fijas.

```bash
npm run evaluar                            # Con la IA de .env; unas 33 consultas, que gastan su cuota
npm run evaluar -- --modelo <nombre>       # Otro modelo del mismo proveedor
npm run evaluar -- --caso sobrecarga       # Un solo caso
npm run evaluar -- --repetir 3 --guardar   # Repite cada caso y guarda el resultado
npm run evaluar -- --reglas                # Las reglas fijas de la demostración, sin IA ni coste
```

- Miden si la IA encuentra el problema, si inventa datos, si sus propuestas se pueden aplicar, si valora bien el riesgo y si ignora las órdenes escondidas en una tarea.
- Conviene repetirlas al cambiar un prompt o un modelo. Con `--minimo 80` el comando termina con error si supera menos del 80% de los casos.
- Lo que no se pueda evaluar, por cuota o por red, se cuenta aparte y no como un fallo.
- Los agentes que planifican proyectos todavía no se evalúan.

[Últimos resultados](evaluaciones/RESULTADOS.md).

**Consumo.** Cada consulta guarda el modelo, los tokens, el tiempo y si falló, nunca su contenido. Para ver el coste, indica los precios de tu proveedor en `IA_PRECIOS`; sin ellos no se estima.

## Usuarios y permisos

`npm run usuario -- correo@ejemplo.com [--admin]` crea un usuario o, si ya existe, cambia su contraseña y cierra sus sesiones. El primero es administrador.

| | Ver | Decidir, auditar y configurar columnas | Conectar proyectos y cambiar sus datos |
|---|---|---|---|
| Administrador | Sí | Todos los proyectos | Sí |
| Gestor (`emailGestor` del proyecto) | Sí | Solo los suyos | No |
| Otros usuarios | Sí | No | No |

Tras 5 intentos fallidos, la cuenta espera 15 minutos. La sesión dura 7 días.

## Aprobaciones

El correo solo enlaza a la propuesta; la decisión se confirma en la página. Una propuesta se puede ajustar antes de aprobarla; si alguien la ajusta mientras otra persona la revisa, la aprobación de la versión anterior no se aplica.

| Estado | Significado |
|---|---|
| `PENDIENTE` | Espera una decisión |
| `EJECUTANDO` | Aprobada; se está aplicando |
| `APLICADA` | El cambio está en el tablero |
| `SIMULADA` | Aprobada en modo simulación: el cambio era válido y no se envió. Si aún hace falta, la siguiente auditoría lo propondrá de nuevo |
| `FALLIDA` | No se pudo aplicar; se puede reintentar o rechazar |
| `RECHAZADA` | Descartada por el gestor |
| `OBSOLETA` | La tarea cambió, se completó o hay una auditoría más reciente |

Los comentarios se publican con una firma que indica que vienen del agente y que el gestor los aprobó.

Cada paso queda en el historial con fecha y usuario. La base de datos impide editarlo o borrarlo.

## API

Salvo `/health`, el webhook y la propia sesión, todo exige haberla iniciado.

| Ruta | Uso |
|---|---|
| `GET /health` | Estado del servicio |
| `GET`, `POST`, `DELETE /api/sesion` | Consultar, iniciar y cerrar sesión |
| `GET /api/conectores` | Aplicaciones disponibles |
| `GET /api/consumo` | Uso de la IA en los últimos 30 días |
| `GET /api/conectores/:tipo/tableros` | Tableros a los que hay acceso |
| `POST /api/conexiones/probar` | Leer un tablero sin guardar nada |
| `GET`, `POST /api/proyectos` | Listar y crear proyectos |
| `GET`, `PUT /api/proyectos/:id` | Detalle; cambiar nombre, gestor o repositorio |
| `GET /api/proyectos/:id/snapshot` | Tablero, métricas y alertas actuales, sin IA |
| `GET /api/proyectos/:id/codigo` | Actividad del repositorio y discrepancias, sin IA |
| `GET /api/proyectos/:id/informe?sprint=:sprintId` | Informe del sprint o, sin él, del proyecto |
| `POST /api/proyectos/:id/sprints` | Crear un sprint |
| `PUT`, `DELETE /api/proyectos/:id/sprints/:sprintId` | Editar o borrar un sprint |
| `POST /api/proyectos/:id/sprints/:sprintId/resumen` | Redactar su resumen con IA |
| `GET`, `POST`, `DELETE /api/proyectos/:id/conversacion` | Leer, preguntar o borrar la conversación propia |
| `PUT /api/proyectos/:id/estados` | Estados de las columnas |
| `PUT /api/proyectos/:id/ajustes` | Reemplazar entrega, zona horaria, equipo, alertas y simulación |
| `GET /api/planes/opciones` | Plantillas disponibles y estado de la IA |
| `GET`, `POST /api/planes` | Listar y crear planes; con `"conAgente": true` lo prepara la IA |
| `GET`, `PUT`, `DELETE /api/planes/:id` | Leer, guardar (`{ "plan": ..., "version": 1 }`) o eliminar un plan |
| `POST /api/planes/:id/ajustes` | Pedir un cambio a la IA, sin guardarlo |
| `POST /api/planes/:id/aprobacion` | Aprobar la versión revisada: `{ "version": 1 }` |
| `GET`, `POST /api/proyectos/:id/seguimiento` | Comparar con el plan; con `{ "dias": { "clave": 3 } }`, según lo que falta en cada tarea |
| `POST /api/proyectos/:id/seguimiento/aplicacion` | Mover en el tablero las fechas revisadas |
| `GET`, `POST /api/planes/:id/tablero` | Ver en qué cuenta se crearía; crear el tablero o continuarlo |
| `GET`, `POST /api/proyectos/:id/auditorias` | Auditorías anteriores y nueva auditoría |
| `GET /api/proyectos/:id/historial` | Últimos 200 eventos |
| `GET /api/auditorias/:id` | Resultado completo |
| `GET /api/acciones` | Propuestas por decidir |
| `GET`, `PUT /api/acciones/:id` | Propuesta con su historial; ajustar su valor |
| `POST /api/acciones/:id/decision` | `{ "decision": "aprobar", "cambio": "<el que se revisó>", "simulacion": false }` o `{ "decision": "rechazar", "motivo": "..." }` |
| `POST /webhook/repo-update` | Recibe eventos de repositorio (solo los registra) |

> Por defecto el servidor solo acepta conexiones de este equipo. Para publicarlo usa HTTPS y define `APP_BASE_URL` con `https://`: así la cookie de sesión viaja cifrada y los enlaces del correo funcionan desde fuera.

## Añadir una aplicación

1. Crea `src/connectors/<app>.js` con `esquemaConfig` y una clase con `tipo`, `capacidades`, `obtenerDatos()` y `aplicarAccion()`.
2. Regístrala en `src/connectors/index.js` con los `campos` que pedirá el formulario de conexión.

`src/connectors/demo.js` es el ejemplo más corto. Las credenciales van en `.env`, nunca en la base de datos.

## Autores

- **Alan Puruncajas** ([Alan-Cuenca](https://github.com/Alan-Cuenca)): primera versión del proyecto, con el cliente de Trello, los agentes Ejecutor, Revisor y Aprobador, la aprobación por correo y el paso a Gemini.
- **Jorge Sailema** ([JorgeAlexand1](https://github.com/JorgeAlexand1)): validación de acciones, métricas, integración con GitHub, almacenamiento en Supabase, seguridad, tests y despliegue.
