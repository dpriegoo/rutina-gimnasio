// Algoritmo de «Toca hoy» (js/day-picker.js): sugiere el siguiente día según el último entrenado
// cronológicamente, los días ya hechos esta semana y el descanso de ~48 h por grupo muscular.
//   npm test
const path = require('path'), assert = require('assert');
const { boot } = require('./page-helper');

(async () => {
  const r = await boot(path.join(__dirname, '..', 'index.html'), { logged: true });
  assert.deepStrictEqual(r.errs, [], 'errores al arrancar: ' + r.errs);
  const w = r.w, d = w.document;
  const DAYS = w.eval('DAYS');
  const hoy = w.localDateStr();
  const add = (s, n) => { const dt = w.parseLocalDate(s); dt.setDate(dt.getDate() + n); return w.localDateStr(dt); };
  const ayer = add(hoy, -1), anteayer = add(hoy, -2);

  function completeDay(dayIdx, fecha, opts){
    const day = DAYS[dayIdx];
    const rows = [];
    day.groups.forEach(g => {
      g.exercises.forEach(ex => {
        rows.push({
          Perfil: 'David',
          Fecha: fecha,
          'Día': day.name,
          Grupo: g.label,
          Ejercicio: ex.name,
          'Peso (kg)': 50,
          Reps: 10,
          Series: (opts && opts.series) || 3,
          Calentamiento: !!(opts && opts.warmup),
          ID: 'id-' + Math.random().toString(36).slice(2),
        });
      });
    });
    return rows;
  }

  // 1) Sin historial: sugiere Día 1 (índice 0)
  w._progressCache = [];
  assert.strictEqual(w.suggestedDayIdx(), 0, 'sin historial debe sugerir Día 1');

  // 2) Ayer (martes) hiciste Día 3 completo, sin haber hecho Día 1 ni Día 2 -> sugiere Día 4 (índice 3)
  w._progressCache = completeDay(2, ayer);
  assert.strictEqual(w.suggestedDayIdx(), 3, 'tras Día 3 ayer debe sugerir Día 4 (sin repetir piernas/hombros ni volver a Día 1)');

  // 3) Ayer hiciste Día 3 parcial (empezado, no completo) -> evita repetir piernas/hombros hoy, sugiere Día 4
  const d3Partial = completeDay(2, ayer).slice(0, 2);
  w._progressCache = d3Partial;
  assert.strictEqual(w.suggestedDayIdx(), 3, 'si Día 3 se empezó ayer, hoy no repite piernas/hombros y sugiere Día 4');

  // 4) Hoy empezaste Día 2 y está sin terminar -> sugiere seguir con Día 2
  w._progressCache = completeDay(2, ayer).concat(completeDay(1, hoy).slice(0, 1));
  assert.strictEqual(w.suggestedDayIdx(), 1, 'un día empezado hoy debe seguir sugerido');

  // 5) Lunes Día 1, ayer martes Día 4 -> Día 2 solapa dorsales (ayer), sugiere Día 5 (índice 4, 0 solapamiento)
  w._progressCache = completeDay(0, anteayer).concat(completeDay(3, ayer));
  assert.strictEqual(w.suggestedDayIdx(), 4, 'tras Día 4 ayer debe evitar Día 2 (dorsales) y sugerir Día 5');

  // 6) Lunes Día 1, descanso martes, hoy miércoles (48 h) -> sugiere Día 2 (índice 1)
  w._progressCache = completeDay(0, anteayer);
  assert.strictEqual(w.suggestedDayIdx(), 1, 'tras 48 h desde Día 1 debe sugerir Día 2');

  // 7) Lunes Día 2, ayer martes Día 3 -> sugiere Día 4 (índice 3)
  w._progressCache = completeDay(1, anteayer).concat(completeDay(2, ayer));
  assert.strictEqual(w.suggestedDayIdx(), 3, 'tras Día 2 y Día 3 ayer debe sugerir Día 4');

  // 8) Solo quedan Día 1 y Día 2 esta semana, ayer hiciste Día 5 (Piernas, Brazos, Core):
  //    Día 1 solapa 1 zona (tríceps) y Día 2 solapa 2 zonas (bíceps, core) -> sugiere Día 1 (menor solapamiento)
  w._progressCache = completeDay(2, anteayer).concat(completeDay(3, anteayer)).concat(completeDay(4, ayer));
  assert.strictEqual(w.suggestedDayIdx(), 0, 'cuando todos solapan, elige el de menor solapamiento muscular (Día 1)');

  // 9) Todos los días completos esta semana -> devuelve -1 y no pinta etiqueta "Toca hoy"
  w._progressCache = [0, 1, 2, 3, 4].flatMap(i => completeDay(i, i < 2 ? hoy : (i < 4 ? ayer : anteayer)));
  assert.strictEqual(w.suggestedDayIdx(), -1, 'con toda la semana completa no sugiere ninguno');
  w.renderDayPicker();
  assert.strictEqual(d.querySelectorAll('#dpGrid .dp-tag').length, 0, 'no debe haber ficha con "Toca hoy" si todo está completo');

  // 10) Calentamiento ayer en Día 3 no cuenta como entrenamiento ni bloquea
  w._progressCache = completeDay(2, ayer, { warmup: true });
  assert.strictEqual(w.suggestedDayIdx(), 0, 'el calentamiento no cuenta como sesión entrenada');

  // 11) Lunes Día 1 inacabado, martes Día 2 completo -> miércoles sigue hacia Día 3 (no obliga a volver a Día 1)
  w._progressCache = completeDay(0, anteayer).slice(0, 2).concat(completeDay(1, ayer));
  assert.strictEqual(w.suggestedDayIdx(), 2, 'un día anterior inacabado no obliga a retroceder en la secuencia');

  // 12) Lunes Día 4 inacabado, martes Día 3 completo -> miércoles NO vuelve a Día 4; sugiere Día 2 sin empezar (0 solapamiento)
  w._progressCache = completeDay(3, anteayer).slice(0, 2).concat(completeDay(2, ayer));
  assert.strictEqual(w.suggestedDayIdx(), 1, 'no debe sugerir un día ya empezado el lunes habiendo días sin empezar');

  w.close();
  console.log('OK day-picker: sugerencia de "Toca hoy" por historial reciente y descanso de 48 h');
  process.exit(0);
})().catch(e => { console.error('FALLO:', e); process.exit(1); });
