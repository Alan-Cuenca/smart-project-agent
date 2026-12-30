# Smart Project Agent

Agente que audita proyectos, detecta retrasos y problemas de carga, y propone cambios que una persona aprueba. No depende de una aplicación concreta: cada herramienta de gestión se conecta mediante un **conector**.

## Arquitectura

```
Conector (Trello, Jira, GitHub o GitLab Issues, demo) -> Modelo común + código -> Ejecutor -> Revisor -> Aprobador -> Validación -> SQLite -> Correo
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
├── agents/         # Ejecutor, Revisor y Aprobador (Gemini) y su versión simulada
├── workflows/      # Auditoría y reporte semanal
├── db/             # SQLite: proyectos, auditorías, acciones, usuarios e historial
├── notifications/  # Correo
└── app.js          # Servidor
web/                # Interfaz (React + Vite)
```

## Inicio rápido

Requiere Node.js 22.13 o superior.

```bash
npm install
npm run demo   # Datos ficticios: sin credenciales, IA ni correo
npm test
```

Para usarlo con un proyecto real, copia `.env.example` a `.env`, completa las credenciales, crea tu usuario e inicia el servidor:

```bash
npm run usuario -- tu@correo.com   # Pide la contraseña sin mostrarla
npm start                          # Compila la interfaz y abre http://localhost:3000
```

Si existe `project.config.json`, se importa como primer proyecto cuando la base está vacía. A partir de ahí manda la base de datos (`data/agente.db`), no ese archivo.

## Interfaz

- **Proyectos:** todos los tableros conectados, con su avance y riesgo.
- **Conectar proyecto:** elige la aplicación y el tablero, revisa qué significa cada columna y crea el proyecto. Nada se guarda hasta el último paso.
- **Resumen:** datos actuales del tablero y diagnóstico de la última auditoría.
- **Código:** actividad de GitHub o GitLab y discrepancias con el tablero.
- **Informes:** burndown y reporte de cada sprint o del proyecto completo.
- **Agente:** responde preguntas sobre el proyecto.
- **Aprobaciones:** valor anterior y propuesto. Puedes aprobar, ajustar o rechazar.
- **Historial y Ajustes:** quién decidió qué; datos del proyecto y estados de sus columnas.

Para desarrollarla, ejecuta `npm run dev` y `npm run dev:web` en dos consolas y abre `http://localhost:5173`.

## Estados de las columnas

Cada columna corresponde a `pendiente`, `en_curso`, `en_revision` o `hecho`. El sistema lo sugiere por el nombre y se corrige en **Ajustes**. Si tus columnas son fases ("Fase 1: Diseño"), usa «Depende de cada tarea» (`por_tarea`): sus tareas cuentan como pendientes hasta que se marquen como completadas en el tablero.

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

Para responder, se envían a Gemini los datos del proyecto: nombres de tareas y personas, descripciones recortadas, discrepancias y decisiones. No se envían los correos de los usuarios de esta aplicación.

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
| `FALLIDA` | No se pudo aplicar; se puede reintentar o rechazar |
| `RECHAZADA` | Descartada por el gestor |
| `OBSOLETA` | La tarea cambió, se completó o hay una auditoría más reciente |

Cada paso queda en el historial con fecha y usuario. La base de datos impide editarlo o borrarlo.

## API

Salvo `/health`, el webhook y la propia sesión, todo exige haberla iniciado.

| Ruta | Uso |
|---|---|
| `GET /health` | Estado del servicio |
| `GET`, `POST`, `DELETE /api/sesion` | Consultar, iniciar y cerrar sesión |
| `GET /api/conectores` | Aplicaciones disponibles |
| `GET /api/conectores/:tipo/tableros` | Tableros a los que hay acceso |
| `POST /api/conexiones/probar` | Leer un tablero sin guardar nada |
| `GET`, `POST /api/proyectos` | Listar y crear proyectos |
| `GET`, `PUT /api/proyectos/:id` | Detalle; cambiar nombre, gestor o repositorio |
| `GET /api/proyectos/:id/snapshot` | Tablero y métricas actuales, sin IA |
| `GET /api/proyectos/:id/codigo` | Actividad del repositorio y discrepancias, sin IA |
| `GET /api/proyectos/:id/informe?sprint=:sprintId` | Informe del sprint o, sin él, del proyecto |
| `POST /api/proyectos/:id/sprints` | Crear un sprint |
| `PUT`, `DELETE /api/proyectos/:id/sprints/:sprintId` | Editar o borrar un sprint |
| `POST /api/proyectos/:id/sprints/:sprintId/resumen` | Redactar su resumen con IA |
| `GET`, `POST`, `DELETE /api/proyectos/:id/conversacion` | Leer, preguntar o borrar la conversación propia |
| `PUT /api/proyectos/:id/estados` | Estados de las columnas |
| `GET`, `POST /api/proyectos/:id/auditorias` | Auditorías anteriores y nueva auditoría |
| `GET /api/proyectos/:id/historial` | Últimos 200 eventos |
| `GET /api/auditorias/:id` | Resultado completo |
| `GET /api/acciones` | Propuestas por decidir |
| `GET`, `PUT /api/acciones/:id` | Propuesta con su historial; ajustar su valor |
| `POST /api/acciones/:id/decision` | `{ "decision": "aprobar", "cambio": "<el que se revisó>" }` o `{ "decision": "rechazar", "motivo": "..." }` |
| `POST /webhook/repo-update` | Recibe eventos de repositorio (solo los registra) |

> Por defecto el servidor solo acepta conexiones de este equipo. Para publicarlo usa HTTPS y define `APP_BASE_URL` con `https://`: así la cookie de sesión viaja cifrada y los enlaces del correo funcionan desde fuera.

## Añadir una aplicación

1. Crea `src/connectors/<app>.js` con `esquemaConfig` y una clase con `tipo`, `capacidades`, `obtenerDatos()` y `aplicarAccion()`.
2. Regístrala en `src/connectors/index.js` con los `campos` que pedirá el formulario de conexión.

`src/connectors/demo.js` es el ejemplo más corto. Las credenciales van en `.env`, nunca en la base de datos.
