import express from 'express';
import { z } from 'zod';
import { registrarConsumo } from '../agents/consumo.js';
import { estadoIA } from '../agents/index.js';
import { calcularCronograma } from '../core/cronograma.js';
import { esZonaValida } from '../core/fechas.js';
import { simulacionGlobal } from '../core/simulacion.js';
import { leerCuenta, listarCreadores } from '../connectors/index.js';
import { iniciarTablero } from '../workflows/crearTablero.js';
import { puedeGestionar } from '../core/decisiones.js';
import { PlanSchema } from '../core/plan.js';
import { listarPlantillas, planDesdePlantilla } from '../core/plantillas.js';
import { proponerAjuste, proponerPlan } from '../workflows/planificacion.js';

const NuevoSchema = z.looseObject({
  plantilla: z.enum(listarPlantillas().map((p) => p.id)),
  // Sin el agente se usa la plantilla tal cual.
  conAgente: z.boolean().default(false),
});
const Version = z.number().int();
const GuardarSchema = z.object({ plan: PlanSchema, version: Version });
const AjusteSchema = z.object({
  plan: PlanSchema,
  peticion: z.string().trim().min(1, 'Escribe qué quieres cambiar.').max(1000, 'Resume la petición en menos de 1000 caracteres.'),
});

const TableroSchema = z.object({
  tipo: z.string().refine((tipo) => listarCreadores().some((c) => c.tipo === tipo), 'no se pueden crear tableros en esa aplicación'),
  version: Version,
  usuarios: z.record(z.string(), z.string().trim().transform((u) => u.replace(/^@/, ''))
    .pipe(z.string().regex(/^[A-Za-z0-9_]{0,100}$/, 'Un usuario de Trello solo lleva letras, números y guiones bajos.'))).default({}),
  zona: z.string().refine(esZonaValida, 'no es una zona horaria válida'),
  programar: z.boolean().default(false),
  desdeCero: z.boolean().default(false),
});

/**
 * Planes de proyectos. Solo los ve quien los gestiona, porque llevan los correos del equipo.
 * Cualquier usuario puede crear los suyos: hasta que se aprueban no afectan a nada más.
 */
export function crearRutasPlanes(repos, { conLimiteIA, exigirAdmin, conectando, generar, ajustar, crearTablero, cuenta = leerCuenta }) {
  const rutas = express.Router();
  const conRegistro = (hacer) => registrarConsumo(repos, { operacion: 'plan' }, hacer);

  const ver = ({ emailGestor, creadoEn, creacion, creacionEstado, ...registro }) => ({
    ...registro,
    gestor: emailGestor,
    tablero: creacionEstado && {
      estado: creacionEstado,
      url: creacion.url ?? null,
      hechas: Object.keys(creacion.tareas ?? {}).length,
      error: creacion.error ?? (creacionEstado === 'FALLIDA' ? 'Se interrumpió antes de terminar.' : null),
      // Lo elegido la vez anterior, para no volver a escribirlo.
      usuarios: creacion.usuarios ?? {},
      programar: Boolean(creacion.programar),
      puedeEmpezarDeCero: Boolean(creacion.sinTablero),
    },
    editable: creacionEstado !== 'CREANDO' && !creacion?.tableroId,
  });
  const conflicto = async (res, id) => {
    const actual = await repos.planes.obtener(id);
    if (!actual) return res.status(404).json({ error: 'Alguien eliminó este plan.' });
    if (!ver(actual).editable) return res.status(409).json({ error: 'El tablero de este plan ya se está creando o existe, así que no se puede cambiar.' });
    res.status(409).json({ error: 'Otra persona cambió el plan mientras lo tenías abierto.', actual: ver(actual) });
  };

  rutas.param('planId', async (req, res, next, id) => {
    req.plan = await repos.planes.obtener(id);
    // El mismo mensaje en los dos casos: no revela qué planes existen.
    if (!req.plan || !puedeGestionar(req.usuario, req.plan.emailGestor)) return res.status(404).json({ error: 'Plan no encontrado.' });
    next();
  });

  rutas.get('/opciones', (req, res) => res.json({ plantillas: listarPlantillas(), ia: estadoIA() }));

  rutas.get('/', async (req, res) => {
    const planes = (await repos.planes.listar()).filter((p) => puedeGestionar(req.usuario, p.emailGestor));
    res.json({
      planes: planes.map(({ id, plan, aprobadoEn, actualizadoEn, creacionEstado }) => {
        const { inicio, fin, cabe, diasDeExceso } = calcularCronograma(plan);
        return { id, nombre: plan.nombre, tareas: plan.tareas.length, inicio, fin, cabe, diasDeExceso, aprobadoEn, actualizadoEn, tablero: creacionEstado };
      }),
    });
  });

  rutas.post('/', async (req, res) => {
    const { plantilla, conAgente, ...datos } = NuevoSchema.parse(req.body);
    // Se valida antes de consultar a la IA: así un dato mal escrito no gasta cuota.
    const base = planDesdePlantilla(plantilla, datos);
    if (conAgente && !base.descripcion) return res.status(400).json({ error: 'Describe el proyecto para que el agente pueda planificarlo.' });
    const { plan, comentario = '', avisos = [] } = conAgente
      ? await conLimiteIA(req.usuario.id, () => conRegistro(() => proponerPlan({ plantilla, ...datos }, generar)))
      : { plan: base };
    const creado = await repos.planes.crear({ plan, emailGestor: req.usuario.email });
    res.status(201).json({ ...ver(creado), comentario, avisos });
  });

  rutas.get('/:planId', (req, res) => res.json(ver(req.plan)));

  // Guardar cambios retira la aprobación: se aprobó otra cosa.
  rutas.put('/:planId', async (req, res) => {
    const guardado = await repos.planes.guardar(req.plan.id, GuardarSchema.parse(req.body));
    if (!guardado) return conflicto(res, req.plan.id);
    res.json(ver(guardado));
  });

  rutas.delete('/:planId', async (req, res) => {
    if (!await repos.planes.borrar(req.plan.id)) return res.status(409).json({ error: 'Espera a que termine de crearse su tablero.' });
    res.status(204).end();
  });

  // Propone sobre el plan que la persona tiene en pantalla, aunque no lo haya guardado. No guarda nada.
  rutas.post('/:planId/ajustes', async (req, res) => {
    const { plan, peticion } = AjusteSchema.parse(req.body);
    const { cronograma, ...propuesta } = await conLimiteIA(req.usuario.id, () => conRegistro(() => proponerAjuste(plan, peticion, ajustar)));
    res.json(propuesta);
  });

  // `version` es la que se revisó: si alguien la cambió entretanto, no se aprueba a ciegas.
  rutas.post('/:planId/aprobacion', async (req, res) => {
    const { version } = z.object({ version: Version }).parse(req.body);
    if (req.plan.plan.tareas.length === 0) return res.status(400).json({ error: 'Añade al menos una tarea antes de aprobar el plan.' });
    const aprobado = await repos.planes.aprobar(req.plan.id, { version, usuario: req.usuario });
    if (!aprobado) return conflicto(res, req.plan.id);
    res.json(ver(aprobado));
  });

  // --- Tablero: usa las credenciales del servidor, así que es solo para administradores ---
  rutas.get('/:planId/tablero', exigirAdmin, async (req, res) => {
    const aplicaciones = listarCreadores();
    const [{ tipo, disponible }] = aplicaciones;
    res.json({ aplicaciones, cuenta: disponible ? await conectando(cuenta(tipo)) : null, simulacion: simulacionGlobal() });
  });
  // Responde enseguida: crear muchas tarjetas lleva cerca de un minuto. El avance se consulta leyendo el plan.
  rutas.post('/:planId/tablero', exigirAdmin, async (req, res) => {
    const { version, usuarios, ...opciones } = TableroSchema.parse(req.body);
    if (simulacionGlobal()) return res.status(409).json({ error: 'El servidor está en modo simulación: no se puede crear el tablero.' });
    if (!req.plan.aprobadoEn) return res.status(409).json({ error: 'Aprueba el plan antes de crear su tablero.' });
    if (opciones.desdeCero && !req.plan.creacion?.sinTablero) return res.status(409).json({ error: 'El tablero empezado sigue existiendo: reanúdalo.' });
    const asignables = new Set(req.plan.plan.equipo.filter((p) => p.asignable).map((p) => p.clave));
    const iniciado = await iniciarTablero(repos, { id: req.plan.id, version }, {
      ...opciones, usuarios: Object.fromEntries(Object.entries(usuarios).filter(([clave, usuario]) => usuario && asignables.has(clave))),
    }, crearTablero);
    if (!iniciado) return conflicto(res, req.plan.id);
    res.status(202).json(ver(iniciado.registro));
  });

  return rutas;
}
