// =====================================================================
// Modo entreno  (training.js)
// Dentro de cada tarjeta: el plan de hoy serie a serie (repeticiones objetivo y RIR de cada una), un toque para dar una serie
// por hecha, cambio de máquina en un paso, temporizador de descanso, barra de sesión (tiempo, progreso, siguiente) y el
// cierre de sesión con su resumen. Lo que se registra pasa por el mismo flujo de siempre (pendientes -> aceptar -> cola).
// Depende de: prescription, day-view, day-picker, outbox, utils, ui-icons.
// =====================================================================

const trainState = {};        // logId -> { peso, reps: {idx: n}, extra, focus }
let trainJustLogged = false;  // solo se felicita al terminar un día tras registrar una serie en esta sesión de la app

function trainSt(logId){ return trainState[logId] || (trainState[logId] = { reps: {} }); }
function trainCard(logId){ const f = document.getElementById(logId); return f ? f.closest('.card') : null; }
function trainDia(cardEl){ const day = DAYS[currentDay]; return cardEl.getAttribute('data-borrow-dia') || (day && day.name) || ''; }

// ---------- Máquina o material ----------
function renderMachineBar(cardEl){
  const ex = cardEl._ex; if (!ex) return;
  const v = cardVariant(cardEl);
  const name = cardEl.querySelector('.mb-name');
  if (name) name.textContent = v || ex.primary || 'La habitual';
  cardEl.querySelectorAll('.alt-opt').forEach(b => { const on = (b.getAttribute('data-v') || '') === v; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
  // Bloque de variante (por estancamiento): se dice hasta cuándo y se puede volver a la habitual
  const plan = cardEl.querySelector('.plan'), bar = cardEl.querySelector('.machine-bar');
  let note = cardEl.querySelector('.mb-block');
  const html = plan && typeof hyBlockNoteHtml === 'function' ? hyBlockNoteHtml(plan.dataset.log, ex.name, v) : '';
  if (!html) { if (note) note.remove(); }
  else if (bar) { if (!note) { bar.insertAdjacentHTML('afterend', html); } else note.outerHTML = html; }
}

function toggleAlt(logId){
  const card = trainCard(logId); if (!card) return;
  const pk = card.querySelector('.alt-picker'), btn = card.querySelector('.mb-swap');
  const open = pk.classList.toggle('open');
  if (btn) btn.setAttribute('aria-expanded', String(open));
}

function useMachine(logId, value){
  const card = trainCard(logId); if (!card) return;
  const sel = card.querySelector('.inp-variante');
  if (sel) sel.value = value;
  const st = trainSt(logId); delete st.peso; st.reps = {};
  const pk = card.querySelector('.alt-picker'); if (pk) pk.classList.remove('open');
  const btn = card.querySelector('.mb-swap'); if (btn) btn.setAttribute('aria-expanded', 'false');
  updateCardHints(card); renderMachineBar(card); renderPlan(card);
  showToast('Registrarás en: ' + (value || (card._ex && card._ex.primary) || 'la habitual'));
}

// El selector de variante del registro manual también mueve el plan
function onVariantChange(sel){
  const card = sel.closest('.card'); if (!card) return;
  const f = card.querySelector('.plan'); if (f) { const st = trainSt(f.dataset.log); delete st.peso; st.reps = {}; }
  updateCardHints(card); renderMachineBar(card); renderPlan(card);
}

// ---------- Plan serie a serie ----------
function planStepper(label, kind, logId, valueHtml, aria, cls){
  const long = String(valueHtml).replace(/<[^>]+>/g, '').length >= (kind === 'reps' ? 3 : 6);   // 112,5 o 100 s: letra algo menor para que quepa
  return '<div' + (cls ? ' class="' + cls + '"' : '') + '><span class="sr-lbl">' + label + '</span><div class="stp">' +
    '<button type="button" data-f="' + kind + '-" aria-label="' + aria + ' menos" onclick="planStep(\'' + logId + '\',\'' + kind + '\',-1)">' + uiIcon('minus') + '</button>' +
    (kind === 'peso'
      // El peso también se puede escribir: los botones suben o bajan un paso fijo, que no siempre es lo que quieres
      ? '<input class="v' + (long ? ' long' : '') + '" type="text" inputmode="decimal" autocomplete="off" enterkeyhint="done" data-f="peso" aria-label="' + aria + ' en kg" value="' + valueHtml + '" onfocus="this.select()" oninput="planPesoInput(\'' + logId + '\', this.value)" onchange="planPesoCommit(\'' + logId + '\', this)" onkeydown="if(event.key===\'Enter\'){this.blur();}">'
      : '<div class="v' + (long ? ' long' : '') + '">' + valueHtml + '</div>') +
    '<button type="button" data-f="' + kind + '+" aria-label="' + aria + ' más" onclick="planStep(\'' + logId + '\',\'' + kind + '\',1)">' + uiIcon('plus') + '</button></div></div>';
}

// Ajuste en vivo: si hoy una serie no salió como estaba prevista, las que faltan se recalculan (solo con series de hoy en esta máquina)
function planLiveCtx(plan, done, idx, complete, v, peso, step){
  const nPlan = plan.sets.length, hoyS = localDateStr();
  const todaySets = done.filter(d => d.fecha === hoyS && (d.variante || '') === (v || ''));
  const live = (!complete && todaySets.length && todaySets.length === done.length) ? rxLive(plan, todaySets, idx, peso, step) : null;
  const goalFor = i => (live && i >= idx && i < nPlan) ? live.reps[i - idx] : plan.sets[Math.min(i, nPlan - 1)].reps;
  return { live: live, goalFor: goalFor };
}
function planLiveHtml(logId, live){
  if (!live) return '';
  return '<div class="sr-live">' + uiIcon('info', 's') + '<span>' + escHtml(live.motivo) + '</span>' +
    (live.sugPeso != null ? '<button type="button" class="link-btn sr-sug" onclick="planUseSug(\'' + logId + '\', ' + live.sugPeso + ')">Usar ' + fmtNum(live.sugPeso, 2) + ' kg</button>' : '') + '</div>';
}

function renderPlan(cardEl){
  const box = cardEl.querySelector('.plan'), ex = cardEl._ex;
  if (!box || !ex || !DAYS[currentDay]) return;
  const logId = box.dataset.log, dia = trainDia(cardEl), v = cardVariant(cardEl);
  const timed = isTimedExercise(ex.name);
  const plan = rxPlan(ex, v), spec = plan.spec, step = timed ? 5 : rxStep(ex, spec, v);
  const done = rxWeekSets(dia, ex.name), st = trainSt(logId);
  const nPlan = plan.sets.length, idx = done.length;
  const complete = idx >= nPlan && !st.extra;
  const nRows = Math.max(nPlan, idx + (st.extra && idx >= nPlan ? 1 : 0));

  // Peso de la serie activa: lo que toques > la última serie de hoy > el plan > la última vez en cualquier máquina > 20 kg
  const lastAny = lastSessionValue(ex.name);
  const basePeso = st.peso !== undefined ? st.peso : (done.length ? done[done.length - 1].peso : (plan.peso != null ? plan.peso : (lastAny ? Number(lastAny.peso) : 20)));
  const target = plan.sets[Math.min(idx, nPlan - 1)];
  const hoyS = localDateStr();
  const { live, goalFor } = planLiveCtx(plan, done, idx, complete, v, basePeso, step);
  const reps = st.reps[idx] !== undefined ? st.reps[idx] : goalFor(idx);
  st.cur = { peso: basePeso, reps: reps, step: step, idx: idx, goal: goalFor(idx), sug: live ? live.sugPeso : null };

  // Calentamiento sugerido (solo pesados, antes de la primera serie de trabajo): se apunta como calentamiento y no cuenta para nada
  const warm = (done.length === 0 && !timed) ? rxWarmup(ex, spec, basePeso, step) : [];
  const warmToday = myRows().filter(r => isWarmupRow(r) && r['Día'] === dia && r['Ejercicio'] === ex.name && String(r['Fecha']).slice(0, 10) === hoyS).length;
  let warmHtml = '';
  if (warm.length) {
    const wopen = !!st.warm;
    warmHtml = '<div class="warm-box"><button type="button" class="warm-toggle" aria-expanded="' + wopen + '" onclick="warmToggle(\'' + logId + '\')">' + uiIcon('flame', 's') + ' Calentamiento <span class="mini-sub">(opcional · ' + warm.length + ' series)</span><span class="grow"></span>' + uiIcon(wopen ? 'chevU' : 'chevD', 's') + '</button>' +
      (wopen ? '<div class="warm-rows">' + warm.map((w, i) => '<div class="warm-row' + (i < warmToday ? ' done' : '') + '"><span class="warm-txt">' + fmtNum(w.peso, 2) + ' kg × ' + w.reps + '</span>' +
        (i < warmToday ? '<span class="warm-ok" aria-label="Hecha">' + uiIcon('check', 's') + '</span>' : '<button type="button" class="warm-go" ' + (i > warmToday ? 'disabled' : '') + ' onclick="warmDone(\'' + logId + '\', ' + i + ')">Hecha</button>') + '</div>').join('') +
        '<div class="mini-sub">Una rampa hacia tu carga de trabajo, con poco cansancio. No cuenta para tus series ni para tu progreso. Es un criterio práctico, no un dato.</div></div>' : '') + '</div>';
  }

  const unit = timed ? 's' : 'reps';
  let rows = '';
  for (let i = 0; i < nRows; i++) {
    const t = plan.sets[Math.min(i, nPlan - 1)], rir = i < nPlan ? t.rir : null;
    const chip = rir === null ? '' : '<span class="rir-chip' + (rir === 0 ? ' f' : '') + '">' + rxRirLabel(rir) + '</span>';
    const goalTxt = 'Serie ' + (i + 1) + (i >= nPlan ? ' extra' : '') + ' · ' + goalFor(i) + ' ' + unit;
    if (i < idx) {
      const d = done[i], tgt = i < nPlan ? t.reps : null;
      const sub = 'Serie ' + (i + 1) + (tgt !== null ? ' · objetivo ' + tgt : '') + (d.variante ? ' · ' + escHtml(d.variante) : '');
      const rirBtn = d.id === undefined ? '' : '<button type="button" class="rir-tag' + (d.rir === null ? ' none' : '') + '" aria-expanded="' + (st.rirOpen === String(d.id)) + '" aria-label="' + (d.rir === null ? 'Anotar cuántas te quedaban' : 'RIR ' + d.rir + ': cambiar') + '" onclick="rirInline(\'' + logId + '\', \'' + jsArg(String(d.id)) + '\')">' + (d.rir === null ? 'RIR' : 'RIR ' + (d.rir >= 3 ? '3+' : d.rir)) + '</button>';
      const inl = (d.id !== undefined && st.rirOpen === String(d.id)) ? '<div class="rir-inline"><span class="sr-lbl">¿Cuántas te quedaban? <button type="button" class="rir-help-btn" onclick="rirHelpOpen()" aria-label="Cómo saber cuántas te quedaban">?</button></span><div class="rir-chips" role="group" aria-label="Repeticiones que te quedaban">' + RIR_CHIPS.map(n => '<button type="button" class="rir-pick" aria-pressed="' + (d.rir === n) + '" onclick="rirInlinePick(\'' + logId + '\', \'' + jsArg(String(d.id)) + '\', ' + n + ')">' + (n === 3 ? '3+' : n) + '</button>').join('') + '</div></div>' : '';
      rows += '<div class="sr done"><span class="sn">' + uiIcon('check') + '</span><div class="sr-main"><div class="sr-goal">' + (timed ? d.reps + ' s' : fmtNum(d.peso, 2) + ' kg × ' + d.reps) + '</div><div class="sr-sub">' + sub + '</div></div>' + rirBtn + inl + '</div>';
    } else if (i === idx) {
      rows += '<div class="sr act"><span class="sn">' + (i + 1) + '</span><div class="sr-main"><div class="sr-goal">' + goalTxt + '</div>' +
        '<div class="sr-sub">' + chip + (rir !== null ? ' ' + rxRirHelp(rir) : '') + '</div>' +
        '<div class="sr-live-slot">' + planLiveHtml(logId, live) + '</div>' + planRirAskHtml(logId, done, idx, hoyS) + '</div>' +
        // El peso ocupa toda la fila (con decimales necesita sitio) y las repeticiones comparten fila con «Hecha»
        '<div class="sr-edit">' +
        (timed ? '' : planStepper('Peso (kg)', 'peso', logId, fmtNum(basePeso, 2), 'Peso', 'sr-peso')) +
        planStepper(timed ? 'Segundos' : 'Repeticiones', 'reps', logId, String(reps), timed ? 'Segundos' : 'Repeticiones') +
        '<button type="button" class="sr-go" data-f="go" onclick="planDone(\'' + logId + '\')">Hecha</button></div></div>';
    } else {
      rows += '<div class="sr"><span class="sn">' + (i + 1) + '</span><div class="sr-main"><div class="sr-goal">' + goalTxt + '</div><div class="sr-sub">' + chip + '</div></div></div>';
    }
  }
  const undo = lastAcceptedByLogId[logId];
  const whyOpen = box.classList.contains('show-why');
  const head = '<div class="plan-head"><div class="plan-title">' + (plan.peso != null || done.length ? 'Plan de hoy' + (plan.peso != null && !timed ? ' · ' + fmtNum(plan.peso, 2) + ' kg' : '') : 'Plan de hoy') + '</div>' +
    '<span class="grow"></span>' + (undo ? '<button type="button" class="link-btn" onclick="undoLastAccept(\'' + logId + '\')">Deshacer última</button>' : '') +
    '<button type="button" class="plan-info" aria-expanded="' + whyOpen + '" aria-label="¿Por qué este plan?" onclick="planToggleWhy(\'' + logId + '\')">' + uiIcon('info') + '</button></div>';
  const microOn = plan.micro > 0 ? '<div class="plan-why">Salto pequeño en esta máquina: ' + fmtNum(plan.micro, 2) + ' kg. <button type="button" class="link-btn" onclick="hyMicroSet(\'' + logId + '\', null)">Cambiar</button></div>' : '';
  const why = '<div class="plan-why">' + escHtml(plan.motivo) + '</div>' + microOn + (spec.nota ? '<div class="plan-note">' + escHtml(spec.nota) + '</div>' : '') + (spec.notaReps ? '<div class="plan-note">' + escHtml(spec.notaReps) + '</div>' : '') +
    (spec.notaRom ? '<div class="plan-rom"><b>Recorrido:</b> ' + escHtml(spec.notaRom) + '</div>' : '');
  // Antes de empezar el ejercicio: estancamiento (con su acción) y pregunta del salto pequeño
  const pre = done.length ? '' : ((typeof hyStallHtml === 'function' ? hyStallHtml(logId, ex, v) : '') + (plan.microAsk && !timed && typeof hyMicroAskHtml === 'function' ? hyMicroAskHtml(logId, plan, step) : ''));
  const foot = complete
    ? '<div class="plan-done">' + uiIcon('check') + ' Ejercicio completo</div><div class="plan-foot"><span class="mini-sub">Descanso recomendado ' + rxFmtRestRange(spec) + '</span><button type="button" class="link-btn" onclick="planExtra(\'' + logId + '\')">Añadir serie extra</button></div>'
    : '<div class="plan-foot"><span class="mini-sub">' + uiIcon('timer', 's') + ' Descanso recomendado ' + rxFmtRestRange(spec) + '</span></div>';
  box.innerHTML = head + why + pre + warmHtml + rows + foot;
  box.setAttribute('data-complete', complete ? '1' : '0');
  if (st.focus) { const f = box.querySelector('[data-f="' + st.focus + '"]'); st.focus = null; if (f && f.focus) f.focus({ preventScroll: true }); }
}

// Si la serie anterior de hoy no tiene RIR (y el descanso ya no lo está pidiendo), se pregunta aquí: sin él, el ajuste en vivo va a ciegas
function planRirAskHtml(logId, done, idx, hoyS){
  const prev = idx > 0 ? done[idx - 1] : null;
  if (!prev || prev.fecha !== hoyS || prev.rir !== null || prev.id === undefined || isTimedExercise(trainCard(logId)._ex.name)) return '';
  const rc = document.getElementById('restCard');
  if (restState && String(restState.setId) === String(prev.id) && rc && !rc.hidden) return '';
  return '<div class="sr-rirask"><span class="sr-lbl">¿Cuántas te quedaban en la serie ' + idx + '? <button type="button" class="rir-help-btn" onclick="rirHelpOpen()" aria-label="Cómo saber cuántas te quedaban">?</button></span>' +
    '<div class="rir-chips" role="group" aria-label="Repeticiones que te quedaban en la serie ' + idx + '">' + RIR_CHIPS.map(n => '<button type="button" class="rir-pick" onclick="rirInlinePick(\'' + logId + '\', \'' + jsArg(String(prev.id)) + '\', ' + n + ')">' + (n === 3 ? '3+' : n) + '</button>').join('') + '</div></div>';
}

// Acepta el peso que propone el ajuste en vivo (las repeticiones se recalculan con él)
function planUseSug(logId, peso){
  const st = trainSt(logId); if (!st.cur) return;
  st.peso = peso; delete st.reps[st.cur.idx]; st.focus = 'go';
  renderPlan(trainCard(logId));
}

function planStep(logId, kind, dir){
  const st = trainSt(logId); if (!st.cur) return;
  const cur = st.cur;
  if (kind === 'peso') st.peso = Math.max(0, Math.round((cur.peso + dir * cur.step) * 100) / 100);
  else st.reps[cur.idx] = Math.max(0, cur.reps + dir * (isTimedExercise(trainCard(logId)._ex.name) ? 5 : 1));
  st.focus = kind + (dir > 0 ? '+' : '-');
  renderPlan(trainCard(logId));
}

// Peso escrito a mano: se guarda mientras escribes (sin repintar, para no perder el foco) y se formatea al salir del campo
function planParsePeso(s){
  const t = String(s).trim().replace(/\s|kg/gi, '').replace(',', '.');
  if (!/^\d*\.?\d*$/.test(t) || t === '' || t === '.') return null;
  return Math.round(Number(t) * 100) / 100;
}
function planPesoInput(logId, s){
  const st = trainSt(logId); if (!st.cur) return;
  const n = planParsePeso(s);
  if (n !== null) { st.peso = n; st.cur.peso = n; }
}
// Sin repintar la tarjeta: si el campo se cierra al pulsar «Hecha» o +/−, ese toque no se pierde
function planPesoCommit(logId, el){
  const st = trainSt(logId); if (!st.cur || !el) return;
  el.value = fmtNum(st.cur.peso, 2);
  el.classList.toggle('long', el.value.length >= 6);
  // Objetivos recalculados con el peso nuevo, retocando solo los textos (sin repintar la tarjeta)
  const card = trainCard(logId), box = card && card.querySelector('.plan'); if (!box) return;
  const ex = card._ex, v = cardVariant(card), plan = rxPlan(ex, v), done = rxWeekSets(trainDia(card), ex.name), idx = st.cur.idx, nPlan = plan.sets.length;
  if (isTimedExercise(ex.name)) return;
  const { live, goalFor } = planLiveCtx(plan, done, idx, idx >= nPlan && !st.extra, v, st.cur.peso, st.cur.step);
  st.cur.goal = goalFor(idx); st.cur.sug = live ? live.sugPeso : null;
  if (st.reps[idx] === undefined) { st.cur.reps = st.cur.goal; const rv = box.querySelector('.sr.act div.v'); if (rv) rv.textContent = String(st.cur.reps); }
  box.querySelectorAll('.sr').forEach((row, i) => { if (i < idx) return; const g = row.querySelector('.sr-goal'); if (g) g.textContent = 'Serie ' + (i + 1) + (i >= nPlan ? ' extra' : '') + ' · ' + goalFor(i) + ' reps'; });
  const slot = box.querySelector('.sr.act .sr-live-slot'), html = planLiveHtml(logId, live);
  if (slot && slot.innerHTML !== html) slot.innerHTML = html;
}

// En pantallas bajas la explicación del plan se pliega para que "Hecha" quede a la vista sin hacer scroll
function planToggleWhy(logId){
  const card = trainCard(logId); if (!card) return;
  card.querySelector('.plan').classList.toggle('show-why'); renderPlan(card);
}

// RIR de una serie ya hecha, desde su propia fila
function rirInline(logId, id){ const st = trainSt(logId); st.rirOpen = st.rirOpen === String(id) ? null : String(id); renderPlan(trainCard(logId)); }
function rirInlinePick(logId, id, n){ rirAnnotate(id, n); trainSt(logId).rirOpen = null; if (typeof updateCardHighlights === 'function') updateCardHighlights(); }

function warmToggle(logId){ const st = trainSt(logId); st.warm = !st.warm; renderPlan(trainCard(logId)); }
function warmDone(logId, i){
  const card = trainCard(logId), st = trainSt(logId); if (!card || !st.cur) return;
  const ex = card._ex, spec = prescriptionSpec(ex, cardVariant(card)), w = rxWarmup(ex, spec, st.cur.peso, st.cur.step)[i];
  if (!w) return;
  sessionEnsureStart();
  quickLogSet(logId, { peso: w.peso, reps: w.reps, variante: cardVariant(card), calentamiento: true });
  renderPlan(card);
}

function planExtra(logId){ trainSt(logId).extra = true; renderPlan(trainCard(logId)); }

// Guarda una serie por el flujo de siempre: pendiente + aceptar (la cola de envío y el "deshacer" siguen igual)
function quickLogSet(logId, v){
  const id = Date.now() + '-' + Math.random().toString(36).slice(2, 7);
  const rows = getPendingRows();
  (rows[logId] = rows[logId] || []).push({ peso: String(v.peso), reps: String(v.reps), variante: v.variante || '', calentamiento: !!v.calentamiento, nota: '', rir: (v.rir === undefined ? null : v.rir), id: id });
  savePendingRows(rows);
  return { id: id, done: acceptPending(logId) };
}

function planDone(logId){
  const card = trainCard(logId), st = trainSt(logId); if (!card || !st.cur) return;
  const ex = card._ex, timed = isTimedExercise(ex.name), v = cardVariant(card), cur = st.cur;
  if (!(cur.reps > 0)) { showToast(timed ? 'Pon los segundos' : 'Pon las repeticiones'); return; }
  // El core (elevación de piernas, crunch…) se hace a menudo sin carga: 0 kg es válido ahí; en el resto, una carga de 0 es un olvido
  const noLoadOk = !timed && prescriptionSpec(ex, v).cat === 'core';
  if (!timed && !noLoadOk && !(cur.peso > 0)) { showToast('Pon la carga de la serie'); return; }
  const plan = rxPlan(ex, v);
  if (cur.idx === 0 && !deloadActive()) rxSavePlan(ex.name, v, plan);   // el plan que viste hoy: la próxima vez se mide lo conseguido contra lo previsto (en descarga no se guarda: el plan normal sigue donde estaba)
  st.peso = cur.peso; st.reps = {}; st.focus = 'go';
  trainJustLogged = true;
  sessionEnsureStart();
  const logged = quickLogSet(logId, { peso: timed ? 0 : cur.peso, reps: cur.reps, variante: v });
  const nextIdx = cur.idx + 1, nPlan = plan.sets.length;
  renderPlan(card);   // primero: así el objetivo de la siguiente ya viene ajustado a la serie que acabas de hacer
  const nx = st.cur && st.cur.idx === nextIdx ? st.cur : null;
  const nxTxt = nx && nx.sug != null ? 'mejor con ' + fmtNum(nx.sug, 2) + ' kg (mira la tarjeta)' : (nx ? nx.goal : plan.sets[nextIdx] && plan.sets[nextIdx].reps) + (timed ? ' s' : ' reps');
  if (nextIdx < nPlan) restStart(rxRestSeconds(plan.spec), 'Siguiente: serie ' + (nextIdx + 1) + ' · ' + nxTxt + ' · ' + rxRirLabel(plan.sets[nextIdx].rir), logged.id);
  else restStart(rxRestSeconds(plan.spec), nextIdx === nPlan ? 'Ejercicio completo. Respira antes del siguiente.' : 'Serie extra hecha.', logged.id);
  st.focus = 'go'; renderPlan(card);   // con el descanso ya abierto, el RIR se pide allí y no también en la tarjeta
}

// ---------- Descanso ----------
let restState = null, restHideTimer = null, restInterval = null;
function restEl(id){ return document.getElementById(id); }

// ---------- Minimizar y mover el descanso ----------
// La tarjeta de descanso tapa la parte baja de la pantalla (y con ella, p. ej., la gráfica del ejercicio). Se puede MINIMIZAR a un
// círculo con el tiempo (botón «−»; al tocar el círculo se vuelve a abrir) y, minimizada, ARRASTRAR a donde no moleste. Se recuerda
// en el dispositivo; con un punto ámbar avisa de que falta anotar el RIR de la serie.
let restMini = false, restPos = null;
try { restMini = localStorage.getItem('restMini') === '1'; const p = JSON.parse(localStorage.getItem('restPos') || 'null'); if (p && isFinite(p.x) && isFinite(p.y)) restPos = p; } catch (e) {}
function restApplyMini(){
  const card = restEl('restCard'); if (!card) return;
  card.classList.toggle('mini', restMini);
  if (restMini && restPos) { card.style.left = restPos.x + 'px'; card.style.top = restPos.y + 'px'; card.style.right = 'auto'; card.style.bottom = 'auto'; restClampPos(card); }
  else { card.style.left = card.style.top = card.style.right = card.style.bottom = ''; }
  card.setAttribute('aria-expanded', String(!restMini));
  if (restMini) { card.setAttribute('tabindex', '0'); card.setAttribute('aria-label', 'Descanso minimizado: toca para abrirlo'); } else card.removeAttribute('tabindex');
}
function restMinimize(on){
  restMini = !!on;
  try { localStorage.setItem('restMini', restMini ? '1' : '0'); } catch (e) {}
  restApplyMini();
}
// Que el círculo no se salga de la pantalla (por ejemplo, tras girar el móvil)
function restClampPos(card){
  const w = window.innerWidth, h = window.innerHeight, r = card.getBoundingClientRect();
  const x = Math.max(4, Math.min(w - r.width - 4, r.left)), y = Math.max(4, Math.min(h - r.height - 4, r.top));
  card.style.left = x + 'px'; card.style.top = y + 'px';
}
let _restDrag = null;
function restDragStart(e){
  const card = restEl('restCard'); if (!card || !restMini || (e.button !== undefined && e.button > 0)) return;
  const r = card.getBoundingClientRect();
  _restDrag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: r.left, oy: r.top, moved: false };
  try { card.setPointerCapture(e.pointerId); } catch (er) {}
  card.addEventListener('pointermove', restDragMove); card.addEventListener('pointerup', restDragEnd); card.addEventListener('pointercancel', restDragEnd);
}
function restDragMove(e){
  const d = _restDrag, card = restEl('restCard'); if (!d || e.pointerId !== d.id) return;
  const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
  if (!d.moved && Math.hypot(dx, dy) < 8) return;   // por debajo de 8 px es un toque, no un arrastre
  d.moved = true; card.classList.add('dragging');
  card.style.left = (d.ox + dx) + 'px'; card.style.top = (d.oy + dy) + 'px'; card.style.right = 'auto'; card.style.bottom = 'auto';
  restClampPos(card);
}
function restDragEnd(e){
  const d = _restDrag, card = restEl('restCard'); if (!d || !card) return;
  card.removeEventListener('pointermove', restDragMove); card.removeEventListener('pointerup', restDragEnd); card.removeEventListener('pointercancel', restDragEnd);
  try { card.releasePointerCapture(d.id); } catch (er) {}
  card.classList.remove('dragging'); _restDrag = null;
  if (d.moved) {
    const r = card.getBoundingClientRect(); restPos = { x: Math.round(r.left), y: Math.round(r.top) };
    try { localStorage.setItem('restPos', JSON.stringify(restPos)); } catch (er) {}
  } else if (e.type === 'pointerup') restMinimize(false);   // un toque en el círculo lo abre
}
// Teclado: el círculo se abre con Intro o espacio
document.addEventListener('keydown', e => {
  const card = restEl('restCard');
  if (card && restMini && !card.hidden && (e.key === 'Enter' || e.key === ' ') && document.activeElement === card) { e.preventDefault(); restMinimize(false); }
});
function restStart(sec, sub, setId){
  restState = { end: Date.now() + sec * 1000, total: sec, sub: sub || '', setId: setId || null, rir: null };
  const card = restEl('restCard'); if (!card) return;
  clearTimeout(restHideTimer);
  card.hidden = false; card.classList.remove('fin');
  restApplyMini();
  restEl('rcTitle').textContent = 'Descanso'; restEl('rcSub').textContent = restState.sub;
  const rr = restEl('rcRir'); if (rr) { rr.hidden = !setId; rr.classList.remove('picked'); if (setId) rr.querySelector('.rir-chips').innerHTML = rirChipsHtml(null, 'rirPick'); }   // anotar el RIR de la serie que acabas de hacer (opcional)
  clearInterval(restInterval); restInterval = setInterval(restTick, 250); restTick();
}
function restTick(){
  const card = restEl('restCard'); if (!restState || !card) return;
  const left = Math.max(0, Math.ceil((restState.end - Date.now()) / 1000));
  const m = Math.floor(left / 60), s = left % 60;
  restEl('rcTime').textContent = m + ':' + String(s).padStart(2, '0');
  restEl('rcProg').style.strokeDashoffset = String(Math.max(0, Math.min(100, 100 * (1 - (restState.end - Date.now()) / (restState.total * 1000)))));
  card.setAttribute('aria-label', 'Descanso' + (restMini ? ' minimizado' : '') + ': quedan ' + left + ' segundos');
  card.classList.toggle('pend', !!(restState.setId && restState.rir === null));
  if (left <= 0) restFinish();
}
function restFinish(){
  clearInterval(restInterval); restInterval = null;
  const card = restEl('restCard'); if (!card) return;
  card.classList.add('fin'); restEl('rcTitle').textContent = '¡A por la siguiente!';
  try { if (navigator.vibrate) navigator.vibrate([160, 80, 160]); } catch (e) {}
  // Si falta el RIR de la serie, el aviso se queda hasta que lo anotes o lo cierres: sin él, el ajuste de las siguientes va a ciegas
  if (!restState || !restState.setId || restState.rir !== null) restHideTimer = setTimeout(restSkip, 7000);
}
// Tras anotar el RIR con el descanso ya terminado, el aviso se va solo
function restRirPicked(){
  const card = restEl('restCard');
  if (card && card.classList.contains('fin')) { clearTimeout(restHideTimer); restHideTimer = setTimeout(restSkip, 2500); }
}
function restAdjust(delta){
  if (!restState) return;
  const card = restEl('restCard');
  if (card && card.classList.contains('fin')) { restState.end = Date.now(); restState.total = Math.max(15, delta); card.classList.remove('fin'); clearTimeout(restHideTimer); restEl('rcTitle').textContent = 'Descanso'; restInterval = setInterval(restTick, 250); }
  restState.end += delta * 1000; restState.total = Math.max(restState.total, Math.ceil((restState.end - Date.now()) / 1000));
  restTick();
}
function restSkip(){
  const pendingRir = restState && restState.setId && restState.rir === null;
  clearInterval(restInterval); restInterval = null; clearTimeout(restHideTimer); restState = null;
  const card = restEl('restCard'); if (card) { card.hidden = true; card.classList.remove('fin'); }
  // Se cerró sin anotar el RIR: la tarjeta del ejercicio lo pregunta en la serie siguiente
  if (pendingRir && typeof dayScreenOpen !== 'undefined' && dayScreenOpen) document.querySelectorAll('#main .card[data-exercise]').forEach(c => renderPlan(c));
}

// ---------- Duración estimada ----------
// Por ejercicio que falta: 45 s por serie + el descanso recomendado entre series; 80 s para cambiar de máquina entre ejercicios.
// Es una estimación (tus tiempos reales varían); cuenta solo las series que quedan.
function dayEstimateMin(day){
  const target = weeklyTarget();
  let sec = 0, n = 0;
  effectiveDayGroups(day).forEach(g => g.exercises.forEach(ex => {
    const left = Math.max(0, target - weeklySeriesCount(day.name, ex.name));
    if (!left) return;
    const spec = prescriptionSpec(ex, '');
    sec += left * 45 + Math.max(0, left - 1) * rxRestSeconds(spec); n++;
  }));
  if (n > 1) sec += (n - 1) * 80;
  return sec ? Math.max(5, Math.round(sec / 60 / 5) * 5) : 0;   // al múltiplo de 5 más cercano: no aparenta más precisión de la que hay
}

// ---------- Barra de sesión ----------
function sessionKey(){ return 'sess_' + getProfile() + '_' + localDateStr() + '_' + currentDay; }
function sessionEndKey(){ return 'sessEnd_' + getProfile() + '_' + localDateStr() + '_' + currentDay; }
function sessionStartGet(){ const n = Number(localStorage.getItem(sessionKey())); return n > 0 ? n : null; }
function sessionEndGet(){ const n = Number(localStorage.getItem(sessionEndKey())); return n > 0 ? n : null; }
function sessionEnsureStart(){
  if (!sessionStartGet()) { try { localStorage.setItem(sessionKey(), String(Date.now())); } catch (e) {} }
  try { localStorage.removeItem(sessionEndKey()); } catch (e) {}
}
function sessionStop(){
  const start = sessionStartGet();
  if (start && !sessionEndGet()) { try { localStorage.setItem(sessionEndKey(), String(Date.now())); } catch (e) {} }
}
function sessionFmt(ms){
  const t = Math.floor(ms / 1000), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : String(m).padStart(2, '0')) + ':' + String(s).padStart(2, '0');
}
function sessionAllDone(){ const c = exerciseCards(); return c.length > 0 && c.every(x => x.classList.contains('done')); }

function dayHasSetsThisWeek(day){
  if (!day) return false;
  const ws = getWeekStart();
  return myRows().some(r => r['Día'] === day.name && !isWarmupRow(r) && parseLocalDate(r['Fecha']) >= ws);
}

function renderSessionBar(){
  const bar = document.getElementById('sessionBar'); if (!bar || !dayScreenOpen) return;
  const start = sessionStartGet(), end = sessionEndGet(), t = document.getElementById('sbTime');
  const now = end || Date.now();
  t.textContent = start && now - start < 8 * 3600e3 ? sessionFmt(Math.max(0, now - start)) : '--:--';
  const cards = exerciseCards(), n = cards.filter(c => c.classList.contains('done')).length;
  const est = dayEstimateMin(DAYS[currentDay]);
  document.getElementById('sbProg').textContent = n + ' de ' + cards.length + ' ejercicios' + (est ? ' · quedan ≈ ' + est + ' min' : '');
  const next = document.getElementById('sbNext'), all = sessionAllDone();
  next.textContent = all ? 'Terminar' : 'Siguiente'; next.classList.toggle('ok', all);
  const endBtn = document.getElementById('sbEnd');
  if (endBtn) {
    endBtn.hidden = all || !dayHasSetsThisWeek(DAYS[currentDay]);
    endBtn.textContent = end ? 'Resumen' : 'Terminar';
  }
}
setInterval(() => { if (typeof dayScreenOpen !== 'undefined' && dayScreenOpen) renderSessionBar(); }, 1000);

function finishSessionEarly(){ showSessionDone(true); }

function sessionNext(){
  if (sessionAllDone()) { trainJustLogged = true; showSessionDone(true); return; }
  const cards = exerciseCards(); let t = -1;
  for (let i = currentExIdx + 1; i < cards.length; i++) if (!cards[i].classList.contains('done')) { t = i; break; }
  if (t < 0) for (let i = 0; i < cards.length; i++) if (!cards[i].classList.contains('done')) { t = i; break; }
  // Entre los pendientes que vienen después, primero el de más prioridad (pesado, o de un músculo corto de series). Solo hacia
  // delante: si te saltaste uno porque la máquina estaba ocupada, no te devuelve a él hasta dar la vuelta.
  const ahead = typeof hyOrder === 'function' ? hyOrder().filter(x => x.i > currentExIdx) : [];
  if (ahead.length) t = ahead[0].i;
  if (t >= 0) goToExercise(t);
}

// ---------- Cierre de sesión ----------
function sessionDoneKey(){ return 'sessDone_' + getProfile() + '_' + localDateStr(getWeekStart()) + '_' + currentDay; }

function bestBeforeWeek(dia, ejercicio){
  const ws = getWeekStart();
  let best = 0;
  myRows().forEach(r => {
    if (r['Día'] !== dia || r['Ejercicio'] !== ejercicio || isWarmupRow(r) || (r['Variante'] || '') !== '') return;
    if (parseLocalDate(r['Fecha']) >= ws) return;
    const p = Number(r['Peso (kg)']) || 0, rp = Number(r['Reps']) || 0, rm = rp ? p * (1 + rp / 30) : 0;
    if (rm > best) best = rm;
  });
  return best;
}

function sessionStats(day){
  const ws = getWeekStart(), lastW0 = getWeekStartOffset(-1);
  const lw = typeof lastNormalWeekStart === 'function' ? lastNormalWeekStart(ws) : lastW0;
  const refNormal = localDateStr(lw) !== localDateStr(lastW0);
  const names = effectiveDayGroups(day).flatMap(g => g.exercises.map(e => e.name));
  const inWeek = (r, from) => { const f = parseLocalDate(r['Fecha']), to = new Date(from); to.setDate(to.getDate() + 7); return f >= from && f < to; };
  const rows = myRows().filter(r => r['Día'] === day.name && !isWarmupRow(r));
  const thisW = rows.filter(r => inWeek(r, ws));
  const lastW = rows.filter(r => inWeek(r, lw) && !(typeof deloadOn === 'function' && deloadOn(String(r['Fecha']).slice(0, 10))));
  const sessionDeload = (typeof deloadActive === 'function' && deloadActive()) || (thisW.length > 0 && typeof deloadOn === 'function' && thisW.every(r => deloadOn(String(r['Fecha']).slice(0, 10))));
  const vol = a => Math.round(a.reduce((s, r) => s + rowVolume(r), 0));
  const sets = thisW.reduce((s, r) => s + (Number(r['Series']) || 0), 0);
  const target = weeklyTarget(), lwTarget = weeklyTargetFor(lw);
  const doneCount = names.filter(n => thisW.filter(r => r['Ejercicio'] === n).reduce((s, r) => s + (Number(r['Series']) || 0), 0) >= target).length;
  const allDone = names.length > 0 && doneCount === names.length;
  const doneNames = names.filter(n => thisW.some(r => r['Ejercicio'] === n));
  const cmpNames = allDone ? names : doneNames;
  const lastCmpW = allDone ? lastW : lastW.filter(r => doneNames.indexOf(r['Ejercicio']) >= 0);
  const lastComplete = cmpNames.length > 0 && cmpNames.every(n => lastW.filter(r => r['Ejercicio'] === n).reduce((s, r) => s + (Number(r['Series']) || 0), 0) >= lwTarget);
  const records = [];
  names.forEach(n => {
    const m = bestMarkInWeek(day.name, n, ws, '');
    if (m && !m.timed && m.rm) { const prev = bestBeforeWeek(day.name, n); if (prev && m.rm > prev * 1.0001) records.push({ name: n, rm: m.rm }); }
  });
  // Comparativa por ejercicio frente a la última semana normal (o última sesión previa si esa semana faltó)
  const wsStr = localDateStr(ws);
  const cmp = [];
  if (typeof pgWeekValue === 'function') {
    doneNames.forEach(n => {
      const cur = pgWeekValue(n, ws, day.name, true);
      if (!cur) return;
      let prev = pgWeekValue(n, lw, day.name);
      if (!prev && typeof exerciseSeries === 'function') {
        const older = exerciseSeries(n).sessions.filter(x => x.fecha < wsStr);
        if (older.length) {
          const last = older[older.length - 1];
          prev = { value: last.value, peso: last.peso, reps: last.reps, timed: last.timed };
        }
      }
      const curTxt = cur.timed ? (cur.reps + 's') : (fmtNum(cur.peso, 2) + 'kg × ' + cur.reps);
      if (!prev || !(prev.value > 0)) { cmp.push({ name: n, curTxt: curTxt, status: 'first', deltaTxt: '1ª vez' }); return; }
      if (cur.timed) {
        const d = cur.reps - prev.reps;
        const status = d > 0 ? 'up' : (d < 0 ? 'down' : 'eq');
        cmp.push({ name: n, curTxt: curTxt, status: status, deltaTxt: d === 0 ? 'Igual' : ((d > 0 ? '+' : '−') + Math.abs(d) + 's') });
      } else {
        const pct = (cur.value / prev.value - 1) * 100;
        const status = pct >= 0.5 ? 'up' : (pct <= -0.5 ? 'down' : 'eq');
        const deltaTxt = status === 'eq' ? 'Igual' : ((pct > 0 ? '+' : '−') + fmtNum(Math.abs(pct), 1) + ' %');
        cmp.push({ name: n, curTxt: curTxt, status: status, deltaTxt: deltaTxt });
      }
    });
  }
  // Plan cumplido: series con tantas repeticiones como las previstas (de los planes guardados esta semana)
  let planned = 0, met = 0;
  const plans = rxLoadPlans();
  effectiveDayGroups(day).forEach(g => g.exercises.forEach(e => {
    const pl = plans[e.name + '|'] || Object.keys(plans).filter(k => k.indexOf(e.name + '|') === 0).map(k => plans[k])[0];
    if (!pl || parseLocalDate(pl.fecha) < ws) return;
    rxWeekSets(day.name, e.name).slice(0, 3).forEach((s, i) => { if (pl.targets[i] !== undefined) { planned++; if (s.reps >= pl.targets[i]) met++; } });
  }));
  let next = -1;
  if (typeof suggestedDayIdx === 'function') next = suggestedDayIdx();
  else {
    for (let k = 1; k < DAYS.length; k++) { const i = (currentDay + k) % DAYS.length; if (!isDayComplete(DAYS[i])) { next = i; break; } }
  }
  const start = sessionStartGet(), end = sessionEndGet();
  // Series de hoy con el RIR anotado (sin las de tiempo): cuantas más, más fino el ajuste en vivo y la próxima sesión
  const hoyRows = rows.filter(r => String(r['Fecha']).slice(0, 10) === localDateStr() && !isTimedExercise(r['Ejercicio']));
  const rirKnown = hoyRows.filter(r => (typeof rowRir === 'function' ? rowRir(r) : null) !== null).length;
  return { sets: sets, volume: vol(thisW), lastVolume: vol(lastCmpW), lastComplete: lastComplete, partial: !allDone, pendingEx: names.length - doneCount, refNormal: refNormal, inDeload: sessionDeload, records: records, cmp: cmp, planned: planned, met: met, next: next, durationMs: start ? Math.max(0, (end || Date.now()) - start) : null, exercises: names.length, rirKnown: rirKnown, rirTotal: hoyRows.length };
}

function sessionDoneHtml(day, s){
  const dn = day.name.split('·')[0].trim();
  const inDeload = s.inDeload !== undefined ? s.inDeload : (typeof deloadActive === 'function' && deloadActive());
  let cmpTxt = 'Volumen · sin comparación justa';
  if (inDeload) cmpTxt = 'Volumen · semana de descarga (baja a propósito)';
  else if (s.lastComplete && s.lastVolume > 0) {
    const pct = Math.round((s.volume - s.lastVolume) / s.lastVolume * 100);
    const refTxt = s.partial ? ('mismos ejercicios (' + (s.refNormal ? 'última normal' : 'sem. pasada') + ')') : (s.refNormal ? 'última semana normal' : 'semana pasada');
    cmpTxt = 'Volumen · ' + (pct >= 0 ? '+' : '−') + Math.abs(pct) + ' % vs. ' + refTxt;
  }
  const stats =
    '<div class="sd-stat"><b>' + (s.durationMs && s.durationMs < 8 * 3600e3 ? Math.max(1, Math.round(s.durationMs / 60000)) + ' min' : '—') + '</b><span>Duración</span></div>' +
    '<div class="sd-stat"><b>' + s.sets + '</b><span>Series de trabajo</span></div>' +
    '<div class="sd-stat"><b>' + fmtNum(s.volume, 0) + ' kg</b><span>' + cmpTxt + '</span></div>' +
    '<div class="sd-stat"><b>' + (s.planned ? s.met + ' de ' + s.planned : '—') + '</b><span>Series dentro del plan</span></div>';
  const recs = s.records.slice(0, 4).map(r => '<div class="sd-li">' + uiIcon('trophy') + '<div><b>' + escHtml(r.name) + '</b><br><span class="mini-sub">Nueva mejor marca: 1RM estimado ' + fmtNum(r.rm, 1) + ' kg</span></div></div>').join('');
  const nextDayTxt = s.next >= 0 ? 'Siguiente día pendiente: <b>' + escHtml(DAYS[s.next].name.split('·')[0].trim()) + '</b>' + (DAYS[s.next].name.split('·')[1] ? ' · ' + escHtml(DAYS[s.next].name.split('·')[1].trim()) : '') : 'Has completado todos los días de la semana.';
  const nextTxt = s.partial && s.pendingEx > 0
    ? 'Te ' + (s.pendingEx === 1 ? 'queda 1 ejercicio' : 'quedan ' + s.pendingEx + ' ejercicios') + ' de este día. Puedes retomarlos o encajarlos desde el resumen semanal.' + (s.next >= 0 ? '<br>' + nextDayTxt : '')
    : nextDayTxt;
  let rirTxt = '';
  if (s.rirTotal) {
    if (s.rirKnown === 0) {
      rirTxt = '<div class="sd-alert" role="alert">' + uiIcon('info') + '<div><b>No estás registrando el RIR; si no lo haces, la progresión no será adecuada.</b><div class="mini-sub" style="margin-top:2px;">Anótalo al acabar cada serie para que el plan ajuste pesos y repeticiones con datos reales.</div></div></div>';
    } else {
      rirTxt = '<div class="sd-rir mini-sub">RIR anotado en ' + s.rirKnown + ' de ' + s.rirTotal + ' series de hoy' + (s.rirKnown < s.rirTotal ? '. Con el RIR de cada serie el plan se ajusta mejor (hoy y la próxima vez).' : '. Así el plan se ajusta con datos reales.') + '</div>';
    }
  }
  let cmpHtml = '';
  if (s.cmp && s.cmp.length) {
    if (inDeload) {
      cmpHtml = '<div class="sd-cmp"><div class="sd-cmp-head">Semana de descarga: no se compara el rendimiento con semanas normales.</div></div>';
    } else {
      const up = s.cmp.filter(x => x.status === 'up').length;
      const eq = s.cmp.filter(x => x.status === 'eq').length;
      const down = s.cmp.filter(x => x.status === 'down').length;
      const bits = [];
      if (up) bits.push('subes en ' + up);
      if (eq) bits.push('mantienes ' + eq);
      if (down) bits.push('bajas en ' + down);
      const head = bits.length ? ('Comparativa con anteriores: ' + bits.join(', ')) : 'Primera sesión registrada de estos ejercicios';
      cmpHtml = '<div class="sd-cmp"><div class="sd-cmp-head">' + head + '</div>' +
        s.cmp.map(x => '<div class="sd-cmp-row"><span class="sd-cmp-name">' + escHtml(x.name) + '</span><span class="sd-cmp-right"><span class="sd-cmp-cur">' + escHtml(x.curTxt) + '</span><span class="sd-cmp-delta ' + x.status + '">' + escHtml(x.deltaTxt) + '</span></span></div>').join('') +
        '</div>';
    }
  }
  return '<div class="sd-grid">' + stats + '</div>' + rirTxt + cmpHtml + (recs ? '<div style="margin-top:14px">' + recs + '</div>' : '') +
    sessionProteinHtml(day, s) +
    '<div class="sd-li" style="border-top:1px solid var(--card-border);margin-top:6px"><span>' + nextTxt + '</span></div>' +
    '<div class="sd-btns"><button type="button" class="pri" onclick="hideSessionDone(true)">Listo</button><button type="button" onclick="hideSessionDone(false); showWeekSummary()">Ver el resumen de la semana</button></div>';
}

function sessionProteinHtml(day, s){
  const bw = typeof getWeightTrend === 'function' ? Number(getWeightTrend().pesoActual) : 0;
  if (!(bw > 0)) {
    return '<div class="sd-li">' + uiIcon('target') + '<div><b>Proteína orientativa</b><br><span class="mini-sub">Registra tu peso corporal en Métricas para calcular los gramos diarios.</span></div></div>';
  }
  const inDeload = s.inDeload !== undefined ? s.inDeload : (typeof deloadActive === 'function' && deloadActive());
  const hasLegs = !!(day && (day.groups || []).some(g => g.label === 'Piernas'));
  const heavy = !inDeload && (hasLegs || (s.sets || 0) >= 16);
  const dayLo = Math.round(bw * 1.6), dayHi = Math.round(bw * 2.2);
  const postLo = Math.round(bw * (heavy ? 0.4 : 0.3)), postHi = Math.round(bw * (heavy ? 0.5 : 0.4));
  const why = inDeload ? 'en descarga mantén el total diario para preservar músculo' : (heavy ? 'sesión exigente / pierna: asegura una toma algo mayor' : 'repartido en 3–4 comidas al día');
  return '<div class="sd-li">' + uiIcon('target') + '<div><b>Proteína hoy: ' + dayLo + '–' + dayHi + ' g/día</b> <span class="mini-sub">(' + fmtNum(bw, 1) + ' kg)</span><br><span class="mini-sub">En la siguiente comida: ~' + postLo + '–' + postHi + ' g (' + why + ').</span></div></div>';
}

let _sdPrev = null;
function showSessionDone(force){
  const day = DAYS[currentDay]; if (!day) return;
  const key = sessionDoneKey();
  if (!force && localStorage.getItem(key)) return;
  try { localStorage.setItem(key, '1'); } catch (e) {}
  sessionStop();
  renderSessionBar();
  restSkip();
  const box = document.getElementById('sessDone'), card = document.getElementById('sdCard');
  document.getElementById('sdTitle').textContent = sessionAllDone() ? 'Sesión completada' : 'Sesión terminada';
  document.getElementById('sdSub').textContent = day.name;
  document.getElementById('sdBody').innerHTML = sessionDoneHtml(day, sessionStats(day));
  box.style.display = 'flex'; _sdPrev = document.activeElement; card.focus({ preventScroll: true });
}
function hideSessionDone(backToDays){
  const box = document.getElementById('sessDone'); box.style.display = 'none';
  if (_sdPrev && _sdPrev.focus && document.contains(_sdPrev)) _sdPrev.focus({ preventScroll: true });
  if (backToDays) showDayPicker();
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && isShown('sessDone')) hideSessionDone(false); });

// Se llama desde updateCardHighlights(): al completar el último ejercicio del día tras registrar una serie
function maybeShowSessionDone(){
  if (!trainJustLogged || !dayScreenOpen) return;
  const day = DAYS[currentDay];
  if (day && isDayComplete(day) && !localStorage.getItem(sessionDoneKey())) { trainJustLogged = false; setTimeout(() => { if (dayScreenOpen && isDayComplete(DAYS[currentDay])) showSessionDone(false); }, 800); }
}
