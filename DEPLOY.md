# Despliegue

Esta guía publica la aplicación gratis con tres servicios. Para usarla en tu equipo basta con el [README](README.md).

| Servicio | Qué hace |
|---|---|
| **Supabase** | Guarda los datos (Postgres) |
| **Render** | Sirve la interfaz y aplica los cambios que se aprueban |
| **GitHub Actions** | Hace las auditorías e informes programados y envía los correos |

Las tareas van aparte porque el plan gratuito de Render se detiene tras 15 minutos sin visitas y no permite enviar correo. Por eso, una auditoría iniciada desde la interfaz no envía ninguno: su resultado se ve en la propia interfaz. La primera visita tras una pausa tarda cerca de un minuto.

> Ninguna credencial va en el repositorio. Se escriben en los paneles de Render y GitHub.

## 1. Supabase

1. Crea un proyecto en <https://supabase.com> y guarda la contraseña de la base.
2. En **Connect → Session pooler**, copia la cadena de conexión y pon en ella tu contraseña. Será `DATABASE_URL`. Si la contraseña tiene símbolos como `@`, `/` o `#`, escríbelos codificados (`%40`, `%2F`, `%23`). La conexión directa no sirve: solo admite IPv6.
3. En los ajustes de la base, en **SSL Configuration**, descarga el certificado. Su contenido será `DATABASE_CA`.

Las tablas se crean solas y quedan cerradas a la API pública de Supabase.

## 2. Render

En <https://render.com>, elige **New → Blueprint** y conecta el repositorio. Render lee [`render.yaml`](render.yaml) y pide los secretos:

| Variable | Valor |
|---|---|
| `DATABASE_URL`, `DATABASE_CA` | Los del paso 1. El certificado se pega completo, con sus saltos de línea |
| `GEMINI_API_KEY` | Clave de <https://aistudio.google.com/apikey> |
| `TRELLO_API_KEY`, `TRELLO_TOKEN` | Los de <https://trello.com/power-ups/admin> |

Para usar otra aplicación u otra IA, añade sus variables en **Environment**; [`.env.example`](.env.example) las explica todas. No hace falta indicar `APP_BASE_URL`: Render ya da su dirección.

Al terminar, `https://TU-APP.onrender.com/health` debe responder `{"status":"ok",...}`.

Desde entonces, cada cambio en `main` se publica solo, siempre que pasen las pruebas de GitHub.

## 3. Tu usuario

Se crea desde tu equipo, porque el plan gratuito de Render no tiene consola. Necesitas Docker.

1. Guarda el certificado de Supabase en la carpeta del proyecto como `ca.crt`.
2. Crea un archivo `.env.produccion`, que Git ignora, con estas dos líneas:

   ```
   DATABASE_URL=postgresql://...
   DATABASE_CA=/ca.crt
   ```

3. Ejecuta:

   ```bash
   docker compose build app
   docker run --rm -it --env-file .env.produccion -v "${PWD}/ca.crt:/ca.crt:ro" smart-project-agent-app node usuario.js tu@correo.com
   ```

4. Borra `.env.produccion`.

El primer usuario es administrador. Los demás solo pueden decidir en los proyectos en los que su correo es el del gestor.

## 4. GitHub Actions

En el repositorio, abre **Settings → Secrets and variables → Actions**.

**Variables:**

| Nombre | Valor |
|---|---|
| `APP_BASE_URL` | La dirección de Render. Sin ella no se ejecuta ninguna tarea programada |
| `TZ` | Opcional: zona de los proyectos que no indiquen la suya. Por defecto, `America/Guayaquil`, como en `render.yaml` |

**Secretos:**

| Nombre | Valor |
|---|---|
| `DATABASE_URL`, `DATABASE_CA`, `GEMINI_API_KEY`, `TRELLO_API_KEY`, `TRELLO_TOKEN` | Los mismos que en Render |
| `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS` | Los de tu correo. Con Gmail: `smtp.gmail.com` y una [contraseña de aplicación](https://support.google.com/accounts/answer/185833) |
| `SMTP_PORT`, `SMTP_SECURE`, `SMTP_FROM` | Opcionales |
| `GH_REPO_TOKEN` | Opcional: el `GITHUB_TOKEN` de `.env.example`, para repositorios privados o Issues |

Para otra aplicación u otra IA, mira los nombres en [`auditoria.yml`](.github/workflows/auditoria.yml). La IA y las aplicaciones deben ser las mismas en Render y en GitHub.

El flujo revisa cada hora qué toca según los **Ajustes** de cada proyecto. GitHub puede retrasarlo, a veces varias horas. Para no esperar, usa **Actions → Auditoría programada → Run workflow**: `diaria` y `semanal` se ejecutan aunque ya se hayan hecho hoy.

En un repositorio público, GitHub desactiva las tareas programadas tras 60 días sin actividad; se reactivan en esa misma pantalla. Sus registros son públicos, así que no muestran las tareas del tablero.

## 5. Primer uso

1. Entra en la dirección de Render con tu usuario y conecta un proyecto.
2. Audítalo y aprueba una propuesta. Como empieza en modo simulación, aparecerá como **Simulada** y el tablero no cambiará.
3. Ejecuta el flujo `diaria` en GitHub y comprueba que llega el correo.

Cuando quieras que las aprobaciones se apliquen, cambia `MODO_SIMULACION` a `"false"` en `render.yaml` y súbelo a `main`. Si lo cambias en el panel, Render lo sobrescribirá la próxima vez que aplique el archivo.

## Si ya usabas la versión anterior

La versión anterior tenía un solo proyecto y se aprobaba con botones en el correo. **Haz esto antes de llevar la nueva a `main`**, porque ese cambio la publica:

1. **Decide las propuestas pendientes.** Los enlaces de los correos antiguos dejarán de funcionar y esas propuestas no se importan. La tabla `acciones_pendientes` se conserva sin usar.
2. **Render, en Environment:** añade `DATABASE_URL`, `DATABASE_CA` y `GEMINI_API_KEY`, porque en un servicio que ya existe no los pide. Puedes usar el mismo proyecto de Supabase. Si el servicio está suspendido, reactívalo.
3. **GitHub:** añade los secretos `DATABASE_URL` y `DATABASE_CA`. Los demás conservan su nombre.
4. **Crea tu usuario** como en el paso 3. Para que quien gestiona el proyecto pueda decidir, su usuario debe tener el correo `projectManagerEmail`.

Al arrancar con la base vacía, el servidor importa el proyecto de `PROJECT_CONFIG_JSON`, que ya está en Render: tablero, gestor, repositorio, fecha de entrega, zona horaria y equipo. Solo ocurre una vez; después se cambia en **Ajustes**. Si la configuración tiene un error, el servidor no arranca y el registro indica qué corregir.

Comprueba en el panel que el servicio pasó de Node a Docker. Si no, cámbialo en **Settings → Build → Source**.

Cuando todo funcione, borra lo que ya no se usa: `ADMIN_TOKEN`, `ACTION_TTL_DAYS`, `NODE_VERSION`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `CRON_*` y `PROJECT_CONFIG_JSON`. **`TRELLO_DRY_RUN` sigue activando la simulación** mientras valga `true`: bórrala también cuando quieras aplicar cambios de verdad.

## En tu propio servidor

`docker compose up -d` inicia todo, incluidas las tareas y el correo. Solo escucha en el propio equipo: pon delante un proxy con HTTPS, como Caddy o nginx, y define en `.env`:

- `APP_BASE_URL`, con la dirección pública (`https://...`). Así la sesión solo viaja cifrada.
- `CABECERA_IP`, con la cabecera en la que el proxy escribe la IP de cada visita, por ejemplo `x-real-ip`. Sin ella, los intentos fallidos de una persona pueden bloquear el acceso a las demás.

## Si algo falla

| Síntoma | Qué revisar |
|---|---|
| Render no termina de publicar | El registro indica el motivo. La versión anterior sigue en marcha |
| «Su certificado no se puede verificar» | `DATABASE_CA` falta o está incompleto |
| «No se encuentra el servidor» | `DATABASE_URL` debe ser la de *Session pooler* |
| No llegan correos | En **Ajustes** se ve el resultado de la última tarea. La auditoría solo escribe si hay propuestas o alertas altas o críticas |
| La auditoría programada no se ejecuta | La variable `APP_BASE_URL` existe en GitHub y el flujo está activo |
