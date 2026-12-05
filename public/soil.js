/**
 * soil.js - Soil Card Recommendation (#soil) upload, Gemini extraction, verification, manual entry, and CRUD.
 */

const SOIL_META = {
  n: { param: 'N', min: 0, max: 1000, unit: 'kg/ha', optional: false },
  p: { param: 'P', min: 0, max: 1000, unit: 'kg/ha', optional: false },
  k: { param: 'K', min: 0, max: 1000, unit: 'kg/ha', optional: false },
  ph: { param: 'ph', min: 3, max: 10, unit: 'pH', optional: false },
  oc: { param: 'oc', min: 0, max: 5, unit: '%', optional: true },
  ec: { param: 'ec', min: 0, max: 10, unit: 'dS/m', optional: true }
};
const SOIL_KEYS = ['n', 'p', 'k', 'ph', 'oc', 'ec'];
const VALID_CARD_EXTS = ['.pdf', '.png', '.jpg', '.jpeg'];

let soilBounds = { N: { min: 0.0, max: 154.0 }, P: { min: 0.0, max: 159.0 }, K: { min: 0.0, max: 225.0 }, ph: { min: 2.86, max: 10.58 } };
let currentReadId = null;
let readValues = null;
let selectedSoilFile = null;
let isManualSoilMode = false;
let defaultReadBtnHtml = null;

// Sets readOnly and optionally clears values on all 6 soil inputs. Input: isReadOnly, clearValues. Output: none.
function setSoilInputsState(isReadOnly, clearValues) {
  for (let i = 0; i < SOIL_KEYS.length; i++) {
    const inp = byId(`input-soil-${SOIL_KEYS[i]}`);
    if (inp) {
      inp.readOnly = isReadOnly;
      if (clearValues) {
        inp.value = '';
        inp.classList.remove('input-invalid');
      }
    }
  }
}

// Updates feedback text and range/error borders on one soil input box. Input: key, cls, msg, isInvalid, isOutRange. Output: none.
function setSoilFieldState(key, cls, msg, isInvalid, isOutRange) {
  byId(`input-soil-${key}`).classList.toggle('input-invalid', isInvalid);
  byId(`box-${key}`).classList.toggle('out-of-range-box', isOutRange);
  const fb = byId(`feedback-${key}`);
  fb.innerHTML = msg;
  fb.className = cls ? `soil-field-feedback ${cls}` : 'soil-field-feedback';
}

// Clears chosen card file selection and hides its banner. Input: none. Output: none.
function clearSelectedSoilFile() {
  selectedSoilFile = null;
  const fi = byId('soil-card-input');
  if (fi) fi.value = '';
  showEl('soil-selected-file', false);
  byId('btn-read-card').disabled = true;
}

// Resets the Soil Card upload and verification form to its initial state. Input: none. Output: none.
function resetSoilUploadForm() {
  currentReadId = null;
  readValues = null;
  isManualSoilMode = false;
  clearSelectedSoilFile();
  if (defaultReadBtnHtml) byId('btn-read-card').innerHTML = defaultReadBtnHtml;

  const hideIds = ['soil-rejection-box', 'soil-envelope-summary', 'soil-engine-box', 'btn-edit-card-values'];
  for (let i = 0; i < hideIds.length; i++) showEl(hideIds[i], false);
  byId('btn-save-to-farm').disabled = true;
  byId('soil-save-msg').innerHTML = '';

  const chk = byId('chk-values-match');
  chk.checked = false;
  chk.disabled = true;
  setText('lbl-values-match', 'These values match my card');
  setSoilInputsState(true, true);
  for (let i = 0; i < SOIL_KEYS.length; i++) {
    const k = SOIL_KEYS[i];
    showEl(`badge-source-${k}`, false);
    showEl(`line-${k}`, false);
    setText(`line-${k}`, '');
    setSoilFieldState(k, '', '', false, false);
  }
}

// Switches #soil view to either upload/manual form or saved values card. Input: soil (Object or null), envCheck. Output: none.
function showSoilView(soil, envCheck) {
  const isSaved = Boolean(soil);
  showEl('soil-upload-view', !isSaved);
  showEl('soil-saved-view', isSaved);
  setPill('soil-status-badge', isSaved ? 'Saved soil values active for this farm' : 'No Soil Record', isSaved ? 'pill-success' : 'pill-info');
  if (!isSaved) return resetSoilUploadForm();

  for (let i = 0; i < 4; i++) {
    const low = SOIL_KEYS[i];
    const upper = SOIL_META[low].param;
    setText(`saved-val-${low}`, (soil[upper] !== null && soil[upper] !== undefined) ? soil[upper] : '--');
    const isOut = Boolean(envCheck && envCheck[upper] && envCheck[upper].out_of_range);
    showEl(`saved-badge-range-${low}`, isOut, 'inline-block');
    const box = byId(`saved-box-${low}`);
    if (box) box.classList.toggle('out-of-range-box', isOut);
  }
  const savedDate = soil.saved_at ? new Date(soil.saved_at).toLocaleDateString() : 'Active';
  setText('saved-soil-meta', `Source: ${soil.soil_source || 'Soil Health Card'} • Recorded: ${savedDate}`);
}

// Loads saved soil status and Model B envelope bounds for active farm. Input: none. Output: Promise<void>.
async function loadSoilPage() {
  const activeFarm = getActiveFarm();
  const hasFarm = Boolean(activeFarm && activeFarm.id);
  showEl('soil-main-container', hasFarm);
  if (!hasFarm) return;
  resetSoilUploadForm();

  try {
    const response = await fetch(`/api/farms/${activeFarm.id}/soil`);
    const data = await response.json();
    if (response.ok && data.envelope_bounds) {
      const upper = ['N', 'P', 'K', 'ph'];
      for (let i = 0; i < upper.length; i++) {
        const b = data.envelope_bounds[upper[i]];
        if (b) soilBounds[upper[i]] = { min: b.min, max: b.max };
      }
    }
    showSoilView((response.ok && data.success && data.saved && data.soil) ? data.soil : null, data.envelope_check);
  } catch (err) {
    showSoilView(null, null);
  }
}

// Updates the provenance badge next to one soil input box. Input: key, val. Output: none.
function updateNutrientBadge(key, val) {
  const badge = byId(`badge-source-${key}`);
  const meta = SOIL_META[key];
  if (!badge) return;
  if (val === null) {
    if (!meta.optional && !isManualSoilMode && readValues) {
      badge.style.display = 'none';
      return;
    }
    setPill(`badge-source-${key}`, meta.optional ? 'Optional' : 'Entered by farmer', meta.optional ? 'pill-secondary' : 'pill-info');
  } else if (readValues && readValues[meta.param] !== undefined && readValues[meta.param] !== null) {
    const unchanged = Math.abs(val - parseFloat(readValues[meta.param])) < 0.001;
    setPill(`badge-source-${key}`, unchanged ? 'Read from card' : 'Edited', unchanged ? 'pill-success' : 'pill-warning');
  } else {
    setPill(`badge-source-${key}`, 'Entered by farmer', 'pill-info');
  }
  badge.style.display = 'inline-block';
}

// Validates one soil input against hard limits and Model B training bounds. Input: key. Output: { allowed, inEnvelope }.
function validateSoilField(key) {
  const meta = SOIL_META[key];
  const raw = byId(`input-soil-${key}`).value.trim();
  if (raw === '') {
    setSoilFieldState(key, '', '', false, false);
    updateNutrientBadge(key, null);
    return { allowed: meta.optional, inEnvelope: true };
  }
  const val = parseFloat(raw);
  if (isNaN(val) || val < meta.min || val > meta.max) {
    const errTxt = isNaN(val) ? '❌ Must be a valid number' : `❌ Value out of allowable range (${meta.min} to ${meta.max} ${meta.unit})`;
    setSoilFieldState(key, 'feedback-error', errTxt, true, false);
    return { allowed: false, inEnvelope: false };
  }
  updateNutrientBadge(key, val);
  if (!meta.optional && (val < soilBounds[meta.param].min || val > soilBounds[meta.param].max)) {
    const b = soilBounds[meta.param];
    setSoilFieldState(key, 'feedback-warning', `⚠️ Outside training range (${b.min}–${b.max})`, false, true);
    return { allowed: true, inEnvelope: false };
  }
  setSoilFieldState(key, 'feedback-success', '✓ In range', false, false);
  return { allowed: true, inEnvelope: true };
}

// Re-validates all 6 soil boxes and updates confirmation checkbox and Save button. Input: none. Output: none.
function runSoilVerification() {
  let allAllowed = true;
  let anyOutside = false;
  for (let i = 0; i < SOIL_KEYS.length; i++) {
    const r = validateSoilField(SOIL_KEYS[i]);
    if (!r.allowed) allAllowed = false;
    if (!r.inEnvelope) anyOutside = true;
  }
  showEl('soil-envelope-summary', allAllowed && anyOutside);

  let matchesRead = Boolean(readValues);
  if (matchesRead) {
    for (let i = 0; i < 4; i++) {
      const k = SOIL_KEYS[i];
      const val = parseFloat(byId(`input-soil-${k}`).value);
      const ref = parseFloat(readValues[SOIL_META[k].param]);
      if (isNaN(val) || isNaN(ref) || Math.abs(val - ref) >= 0.001) {
        matchesRead = false;
        break;
      }
    }
  }
  setText('lbl-values-match', (isManualSoilMode || !matchesRead) ? 'I confirm these values are correct' : 'These values match my card');
  const chk = byId('chk-values-match');
  chk.disabled = !allAllowed;
  byId('btn-save-to-farm').disabled = !(allAllowed && chk.checked);
}

// Validates selected file extension and shows selected file bar. Input: file. Output: none.
function handleSoilFileSelection(file) {
  const lower = file.name.toLowerCase();
  let supported = false;
  for (let i = 0; i < VALID_CARD_EXTS.length; i++) {
    if (lower.endsWith(VALID_CARD_EXTS[i])) {
      supported = true;
      break;
    }
  }
  const rejBox = byId('soil-rejection-box');
  if (!supported) {
    rejBox.innerHTML = `<strong>⚠️ Unsupported File:</strong> Soil Card accepts ONLY PDF, PNG, JPG, and JPEG. (Uploaded "${escapeHtml(file.name)}").`;
    rejBox.style.display = 'block';
    return;
  }
  selectedSoilFile = file;
  setText('soil-selected-filename', file.name);
  showEl('soil-selected-file', true, 'flex');
  byId('btn-read-card').disabled = false;
  rejBox.style.display = 'none';
}

// Displays card read error and clears cached readId state. Input: htmlMsg. Output: none.
function showSoilCardRejection(htmlMsg) {
  const rejBox = byId('soil-rejection-box');
  rejBox.innerHTML = htmlMsg;
  rejBox.style.display = 'block';
  currentReadId = null;
  readValues = null;
  runSoilVerification();
}

// Populates nutrient inputs and matched card lines after a successful upload read. Input: d Object. Output: none.
function populateCardReadResult(d) {
  const src = d.values || d;
  currentReadId = d.readId || null;
  readValues = { N: src.N, P: src.P, K: src.K, ph: src.ph };
  setSoilInputsState(true, false);
  showEl('btn-edit-card-values', true, 'inline-flex');
  isManualSoilMode = false;
  showEl('soil-engine-box', true);
  setText('soil-engine-badge', d.engine || '--');

  const lines = d.matched_lines || {};
  const loaded = { n: readValues.N, p: readValues.P, k: readValues.K, ph: readValues.ph, oc: d.oc, ec: d.ec };
  for (let i = 0; i < SOIL_KEYS.length; i++) {
    const k = SOIL_KEYS[i];
    const val = loaded[k];
    byId(`input-soil-${k}`).value = (val !== null && val !== undefined) ? val : '';
    const text = lines[SOIL_META[k].param] || '';
    setText(`line-${k}`, text ? `Matched line: "${text}"` : '');
    showEl(`line-${k}`, Boolean(text));
  }
  const chk = byId('chk-values-match');
  chk.disabled = false;
  chk.checked = false;
  runSoilVerification();
}

// Uploads selected Soil Health Card to POST /api/soil/upload for reading. Input: none. Output: Promise<void>.
async function readUploadedSoilCard() {
  if (!selectedSoilFile) return;
  const readBtn = byId('btn-read-card');
  readBtn.disabled = true;
  readBtn.innerHTML = '<span>⏳ Reading card...</span>';
  showEl('soil-rejection-box', false);

  const formData = new FormData();
  formData.append('soil_card', selectedSoilFile);
  try {
    const response = await fetch('/api/soil/upload', { method: 'POST', body: formData });
    const data = await response.json();
    if (!response.ok || !data.success) {
      showSoilCardRejection(`<strong>⚠️ Soil Card Rejected:</strong> ${escapeHtml(data.error || data.reject_reason || 'Failed to read soil card.')}`);
    } else {
      populateCardReadResult(data);
    }
  } catch (err) {
    showSoilCardRejection(`<strong>⚠️ Network / Processing Error:</strong> ${escapeHtml(err.message)}`);
  }
  readBtn.disabled = false;
  if (defaultReadBtnHtml) readBtn.innerHTML = defaultReadBtnHtml;
}

// Builds JSON save payload including optional OC, EC, and readId. Input: n, p, k, ph. Output: payload Object.
function buildSoilPayload(n, p, k, ph) {
  const payload = { n: n, p: p, k: k, ph: ph };
  const rawOc = byId('input-soil-oc').value.trim();
  const rawEc = byId('input-soil-ec').value.trim();
  if (rawOc !== '' && !isNaN(parseFloat(rawOc))) payload.oc = parseFloat(rawOc);
  if (rawEc !== '' && !isNaN(parseFloat(rawEc))) payload.ec = parseFloat(rawEc);
  if (currentReadId) payload.readId = currentReadId;
  return payload;
}

// Saves verified soil values (plus readId if from card) to POST /api/farms/{id}/soil. Input: none. Output: Promise<void>.
async function saveSoilToFarm() {
  const activeFarm = getActiveFarm();
  if (!activeFarm || !activeFarm.id) return;
  const n = parseFloat(byId('input-soil-n').value);
  const p = parseFloat(byId('input-soil-p').value);
  const k = parseFloat(byId('input-soil-k').value);
  const ph = parseFloat(byId('input-soil-ph').value);
  if (isNaN(n) || isNaN(p) || isNaN(k) || isNaN(ph)) {
    byId('soil-save-msg').innerHTML = '<span style="color: #DC2626;">All four values (N, P, K, pH) must be valid numbers.</span>';
    return;
  }
  const saveBtn = byId('btn-save-to-farm');
  const saveMsg = byId('soil-save-msg');
  saveBtn.disabled = true;
  saveMsg.innerHTML = '<span style="color: var(--muted);">Saving soil values to farm...</span>';
  try {
    const response = await fetch(`/api/farms/${activeFarm.id}/soil`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(buildSoilPayload(n, p, k, ph)) });
    const data = await response.json();
    if (!response.ok || !data.success) {
      saveMsg.innerHTML = `<span style="color: #DC2626;">${escapeHtml(data.error || 'Error saving soil values')}</span>`;
      saveBtn.disabled = false;
      return;
    }
    showSoilView(data.soil, { N: { out_of_range: n < soilBounds.N.min || n > soilBounds.N.max }, P: { out_of_range: p < soilBounds.P.min || p > soilBounds.P.max }, K: { out_of_range: k < soilBounds.K.min || k > soilBounds.K.max }, ph: { out_of_range: ph < soilBounds.ph.min || ph > soilBounds.ph.max } });
  } catch (err) {
    saveMsg.innerHTML = `<span style="color: #DC2626;">${escapeHtml(err.message)}</span>`;
    saveBtn.disabled = false;
  }
}

// Removes saved soil values via DELETE /api/farms/{id}/soil. Input: none. Output: Promise<void>.
async function removeSavedSoil() {
  const activeFarm = getActiveFarm();
  if (!activeFarm || !activeFarm.id) return;
  if (!confirm(`Remove saved soil values from "${activeFarm.farm_name || activeFarm.id}"?`)) return;
  try {
    const response = await fetch(`/api/farms/${activeFarm.id}/soil`, { method: 'DELETE' });
    const data = await response.json();
    if (response.ok && data.success) showSoilView(null, null);
    else alert('Failed to remove soil record: ' + (data.error || 'Server error'));
  } catch (err) {
    alert('Network error removing soil record: ' + err.message);
  }
}

// Clears chosen card file when Clear is clicked inside dropzone. Input: event. Output: none.
function onClearFileClick(event) {
  event.stopPropagation();
  clearSelectedSoilFile();
  showEl('soil-rejection-box', false);
}

// Triggers hidden file picker when upload dropzone is clicked. Input: none. Output: none.
function onDropzoneClick() { byId('soil-card-input').click(); }

// Highlights dropzone when a file is dragged over it. Input: event. Output: none.
function onDropzoneDragOver(event) { event.preventDefault(); byId('soil-dropzone').classList.add('dragover'); }

// Removes highlight when dragged file leaves dropzone. Input: none. Output: none.
function onDropzoneDragLeave() { byId('soil-dropzone').classList.remove('dragover'); }

// Passes dropped card file to validation handler. Input: event. Output: none.
function onDropzoneDrop(event) {
  event.preventDefault();
  byId('soil-dropzone').classList.remove('dragover');
  if (event.dataTransfer.files && event.dataTransfer.files.length > 0) handleSoilFileSelection(event.dataTransfer.files[0]);
}

// Passes file picked via file input to validation handler. Input: none. Output: none.
function onFileInputChange() {
  const fi = byId('soil-card-input');
  if (fi.files && fi.files.length > 0) handleSoilFileSelection(fi.files[0]);
}

// Unlocks card-extracted nutrient boxes so values can be edited. Input: none. Output: none.
function onEditCardValuesClick() {
  setSoilInputsState(false, false);
  byId('input-soil-n').focus();
  runSoilVerification();
}

// Switches Soil Card form to blank manual entry mode. Input: none. Output: none.
function onEnterManuallyClick() {
  resetSoilUploadForm();
  isManualSoilMode = true;
  setSoilInputsState(false, true);
  byId('input-soil-n').focus();
  runSoilVerification();
}

// Loads saved N, P, K, pH into editable manual mode from Saved View. Input: none. Output: none.
function onEditSavedSoilClick() {
  const vals = [byId('saved-val-n').textContent, byId('saved-val-p').textContent, byId('saved-val-k').textContent, byId('saved-val-ph').textContent];
  showSoilView(null, null);
  isManualSoilMode = true;
  setSoilInputsState(false, true);
  for (let i = 0; i < 4; i++) byId(`input-soil-${SOIL_KEYS[i]}`).value = vals[i] !== '--' ? vals[i] : '';
  byId('input-soil-n').focus();
  runSoilVerification();
}

// Attaches Soil Card page dropzone, button, and input listeners on load. Input: none. Output: none.
function initSoilPage() {
  const readBtn = byId('btn-read-card');
  if (readBtn) defaultReadBtnHtml = readBtn.innerHTML;
  const dz = byId('soil-dropzone');
  const fi = byId('soil-card-input');
  if (dz && fi) {
    dz.addEventListener('click', onDropzoneClick);
    dz.addEventListener('dragover', onDropzoneDragOver);
    dz.addEventListener('dragleave', onDropzoneDragLeave);
    dz.addEventListener('drop', onDropzoneDrop);
    fi.addEventListener('change', onFileInputChange);
  }
  byId('btn-clear-file').addEventListener('click', onClearFileClick);
  byId('btn-read-card').addEventListener('click', readUploadedSoilCard);
  byId('btn-edit-card-values').addEventListener('click', onEditCardValuesClick);
  byId('btn-enter-manually').addEventListener('click', onEnterManuallyClick);
  byId('btn-clear-soil').addEventListener('click', resetSoilUploadForm);
  byId('btn-save-to-farm').addEventListener('click', saveSoilToFarm);
  byId('btn-edit-saved-soil').addEventListener('click', onEditSavedSoilClick);
  byId('btn-remove-saved-soil').addEventListener('click', removeSavedSoil);
  byId('chk-values-match').addEventListener('change', runSoilVerification);
  for (let i = 0; i < SOIL_KEYS.length; i++) {
    const inp = byId(`input-soil-${SOIL_KEYS[i]}`);
    if (inp) { inp.addEventListener('input', runSoilVerification); inp.addEventListener('change', runSoilVerification); }
  }
}

document.addEventListener('DOMContentLoaded', initSoilPage);
