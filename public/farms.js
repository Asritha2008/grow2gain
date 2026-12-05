/**
 * farms.js - Farm Management: 2-step add/edit wizard, Telangana village filter, cards, and active farm state.
 */

let allFarmsList = [];
let editingFarmId = null;

// Switches between 'register' wizard tab and 'holdings' list tab. Input: tabName. Output: none.
function switchFarmTab(tabName) {
  const isReg = tabName === 'register';
  byId('tab-btn-register').classList.toggle('active', isReg);
  byId('tab-btn-register').setAttribute('aria-selected', isReg ? 'true' : 'false');
  byId('panel-register').classList.toggle('active', isReg);
  byId('tab-btn-holdings').classList.toggle('active', !isReg);
  byId('tab-btn-holdings').setAttribute('aria-selected', isReg ? 'false' : 'true');
  byId('panel-holdings').classList.toggle('active', !isReg);
  if (!isReg) fetchFarmsList();
}

// Updates wizard stepper nodes and active step content (1 or 2). Input: stepNumber. Output: none.
function goToWizardStep(stepNumber) {
  for (let i = 1; i <= 2; i++) {
    const node = byId(`node-step-${i}`);
    const content = byId(`step-content-${i}`);
    if (node) {
      node.classList.toggle('active', i === stepNumber);
      node.classList.toggle('completed', i < stepNumber);
    }
    if (content) content.classList.toggle('active', i === stepNumber);
  }
}

// Clears all inline validation error texts and red input borders. Input: none. Output: none.
function clearFarmErrors() {
  const ids = ['err-farm-name', 'err-land-area', 'err-state', 'err-district', 'err-village'];
  for (let i = 0; i < ids.length; i++) setText(ids[i], '');
  const bad = document.querySelectorAll('.input-has-error');
  for (let i = 0; i < bad.length; i++) bad[i].classList.remove('input-has-error');
}

// Highlights one invalid input, displays its error text, and returns null. Input: inputId, errorId, msg. Output: null.
function setFarmError(inputId, errorId, msg) {
  const el = byId(inputId);
  if (el) el.classList.add('input-has-error');
  setText(errorId, msg);
  return null;
}

// Validates Step 1 fields (farm name 2-100 chars, land area > 0). Input: none. Output: boolean.
function validateFarmStep1() {
  clearFarmErrors();
  let ok = true;
  const name = (byId('farm-farm-name').value || '').trim();
  const area = parseFloat((byId('farm-land-area').value || '').trim());
  if (!name || name.length < 2 || name.length > 100) {
    setFarmError('farm-farm-name', 'err-farm-name', 'Farm name must be between 2 and 100 characters.');
    ok = false;
  }
  if (isNaN(area) || area <= 0) {
    setFarmError('farm-land-area', 'err-land-area', 'Land area (acres) is required and must be greater than 0.');
    ok = false;
  }
  return ok;
}

// Toggles plain text village input vs Telangana dropdown and resets dropdown options. Input: msg. Output: none.
function resetVillageUi(msg) {
  const sel = byId('farm-state');
  const isTg = Boolean(sel && sel.value.trim().toLowerCase() === 'telangana');
  showEl('village-text-container', !isTg, 'flex');
  showEl('village-dropdown-container', isTg, 'flex');
  const selVillage = byId('farm-village-select');
  if (msg && selVillage) {
    selVillage.innerHTML = `<option value="">${escapeHtml(msg)}</option>`;
    selVillage.disabled = true;
  }
  const flt = byId('farm-village-filter');
  if (flt) flt.value = '';
}

// Fetches Telangana villages for a district into the dropdown. Input: districtName, preselect. Output: Promise<void>.
async function loadTelanganaVillages(districtName, preselect) {
  const sel = byId('farm-village-select');
  if (!sel || !districtName) return resetVillageUi('-- Select District First --');
  resetVillageUi('Loading villages...');
  try {
    const response = await fetch(`/api/locations/villages?state=Telangana&district=${encodeURIComponent(districtName)}`);
    const data = await response.json();
    if (!response.ok || !data.success || !Array.isArray(data.villages) || data.villages.length === 0) {
      return resetVillageUi('No villages found for this district');
    }
    sel.innerHTML = `<option value="">-- Select Village (${data.count} available) --</option>`;
    for (let i = 0; i < data.villages.length; i++) {
      const opt = document.createElement('option');
      opt.value = data.villages[i].village;
      opt.textContent = `${data.villages[i].village} (${data.villages[i].mandal})`;
      sel.appendChild(opt);
    }
    sel.disabled = false;
    if (preselect) sel.value = preselect;
  } catch (err) {
    resetVillageUi('Error loading villages');
  }
}

// Filters visible Telangana village options from search text. Input: none. Output: none.
function filterTelanganaVillages() {
  const flt = byId('farm-village-filter');
  const sel = byId('farm-village-select');
  if (!flt || !sel) return;
  const q = flt.value.trim().toLowerCase();
  const opts = sel.querySelectorAll('option');
  for (let i = 1; i < opts.length; i++) opts[i].style.display = opts[i].textContent.toLowerCase().includes(q) ? '' : 'none';
}

// Handles State dropdown changes by reloading districts and resetting villages. Input: none. Output: none.
function onStateChange() {
  clearFarmErrors();
  loadDistrictsDropdown(byId('farm-state').value, byId('farm-district'));
  resetVillageUi('-- Select District First --');
  byId('farm-village').value = '';
}

// Handles District dropdown changes by loading Telangana villages when needed. Input: none. Output: Promise<void>.
async function onDistrictChange() {
  clearFarmErrors();
  byId('farm-village').value = '';
  const stateVal = byId('farm-state').value.trim().toLowerCase();
  const distVal = byId('farm-district').value;
  if (stateVal === 'telangana' && distVal) await loadTelanganaVillages(distVal, '');
  else resetVillageUi('-- Select District First --');
}

// Copies the selected Telangana village into the hidden village text input. Input: none. Output: none.
function onVillageSelectChange() {
  clearFarmErrors();
  byId('farm-village').value = byId('farm-village-select').value;
}

// Validates Step 2 fields and builds the farm JSON payload or null. Input: none. Output: Object or null.
function buildValidatedFarmPayload() {
  const selState = byId('farm-state');
  const selDistrict = byId('farm-district');
  const state = selState ? selState.value : '';
  const district = selDistrict ? selDistrict.value : '';
  const village = (byId('farm-village').value || '').trim();
  if (!state) return setFarmError('farm-state', 'err-state', 'Please select a state.');
  if (!district) return setFarmError('farm-district', 'err-district', 'Please select a district.');
  if (!village || village.length < 2) return setFarmError('farm-village', 'err-village', 'Please enter or select a village name (at least 2 characters).');

  const opt = selDistrict.options[selDistrict.selectedIndex];
  const lat = (opt && opt.dataset.lat) ? parseFloat(opt.dataset.lat) : 0;
  const lon = (opt && opt.dataset.lon) ? parseFloat(opt.dataset.lon) : 0;
  return {
    farm_name: byId('farm-farm-name').value.trim(), land_area: parseFloat(byId('farm-land-area').value.trim()),
    state: state, district: district, village: village, village_lat: lat || null, village_lon: lon || null, location_precision: 'district'
  };
}

// Resets the farm form wizard back to empty Create mode on Step 1. Input: none. Output: none.
function resetFarmWizard() {
  editingFarmId = null;
  const form = byId('wizard-farm-form');
  if (form) form.reset();
  showEl('btn-cancel-edit', false);
  setText('tab-register-label', 'Register Farm');
  setText('btn-save-farm-text', 'Save Farm');
  byId('btn-save-farm').disabled = false;
  resetVillageUi('-- Select District First --');
  clearFarmErrors();
  goToWizardStep(1);
}

// Submits the farm form to create (POST) or update (PUT) a farm plot. Input: event. Output: Promise<void>.
async function saveFarmForm(event) {
  event.preventDefault();
  clearFarmErrors();
  if (!validateFarmStep1()) return goToWizardStep(1);
  const payload = buildValidatedFarmPayload();
  if (!payload) return;

  const saveBtn = byId('btn-save-farm');
  const isEdit = Boolean(editingFarmId);
  saveBtn.disabled = true;
  setText('btn-save-farm-text', isEdit ? 'Updating...' : 'Saving...');
  try {
    const url = isEdit ? `/api/farms/${editingFarmId}` : '/api/farms';
    const response = await fetch(url, { method: isEdit ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const data = await response.json();
    if (response.ok && data.success) {
      alert(isEdit ? 'Farm profile updated successfully!' : 'Farm plot registered successfully!');
      const active = getActiveFarm();
      if ((!isEdit || (active && active.id === editingFarmId)) && data.farm) setActiveFarm(data.farm);
      resetFarmWizard();
      return switchFarmTab('holdings');
    }
    alert('Error saving farm: ' + (data.error || 'Server rejected request'));
  } catch (err) {
    alert('Failed to save farm record: ' + err.message);
  }
  saveBtn.disabled = false;
  setText('btn-save-farm-text', isEdit ? 'Update Farm' : 'Save Farm');
}

// Finds a farm by ID inside an array. Input: farms Array, farmId number. Output: farm Object or null.
function findFarmById(farms, farmId) {
  for (let i = 0; i < farms.length; i++) if (farms[i].id === farmId) return farms[i];
  return null;
}

// Builds HTML markup for one farm holding card. Input: farm, isActive. Output: HTML string.
function buildFarmCardHtml(farm, isActive) {
  const precision = farm.location_precision === 'district' ? 'District centre' : 'Village';
  const precisionCls = farm.location_precision === 'district' ? 'precision-district' : 'precision-village';
  const created = farm.created_at ? new Date(farm.created_at).toLocaleDateString() : 'Recorded';
  const activeTag = isActive ? '<div class="holding-active-tag">✓ Active Farm</div>' : '';
  const area = (farm.land_area && Number(farm.land_area) > 0) ? `${escapeHtml(farm.land_area)} Acres` : '<span style="color: var(--danger); font-weight: 600;">Not specified (Click Edit to add)</span>';
  const useBtn = !isActive
    ? `<button class="btn btn-primary btn-sm btn-use-farm" data-id="${farm.id}"><span>Use this farm</span></button>`
    : '<button class="btn btn-secondary btn-sm" disabled style="opacity: 0.8;"><span>Active Farm</span></button>';

  return `<div>${activeTag}<div class="holding-header"><div><h4 class="holding-title">${escapeHtml(farm.farm_name || 'Farm Plot')}</h4></div>`
    + `<span class="precision-badge ${precisionCls}">${precision}</span></div>`
    + `<div class="holding-details-list"><div class="detail-item"><span class="detail-label">Location</span><span class="detail-value">${escapeHtml(farm.village)}, ${escapeHtml(farm.district)}, ${escapeHtml(farm.state)}</span></div>`
    + `<div class="detail-item"><span class="detail-label">Land Area</span><span class="detail-value">${area}</span></div></div>`
    + `<div style="font-size: 11px; color: var(--muted); margin-bottom: 12px;">Registered: ${escapeHtml(created)} &bull; Lat: ${escapeHtml(farm.village_lat || farm.latitude || '-')}, Lon: ${escapeHtml(farm.village_lon || farm.longitude || '-')}</div></div>`
    + `<div class="holding-actions">${useBtn}<button class="btn btn-secondary btn-sm btn-edit-farm" data-id="${farm.id}"><span>Edit</span></button>`
    + `<button class="btn btn-danger btn-sm btn-delete-farm" data-id="${farm.id}"><span>Delete</span></button></div>`;
}

// Sets the clicked farm as active and reloads the list. Input: event. Output: none.
function onUseFarmClick(event) {
  const farm = findFarmById(allFarmsList, parseInt(event.currentTarget.getAttribute('data-id'), 10));
  if (farm) {
    setActiveFarm(farm);
    fetchFarmsList();
  }
}

// Opens the wizard to edit the clicked farm. Input: event. Output: none.
function onEditFarmClick(event) {
  const farm = findFarmById(allFarmsList, parseInt(event.currentTarget.getAttribute('data-id'), 10));
  if (farm) prefillWizardForEdit(farm);
}

// Prompts and deletes the clicked farm. Input: event. Output: none.
function onDeleteFarmClick(event) {
  deleteFarmById(parseInt(event.currentTarget.getAttribute('data-id'), 10));
}

// Renders holding cards into container and binds Use, Edit, Delete listeners. Input: container, farms, active. Output: none.
function renderHoldingsCards(container, farms, active) {
  container.innerHTML = '';
  for (let i = 0; i < farms.length; i++) {
    const isActive = Boolean(active && active.id === farms[i].id);
    const card = document.createElement('div');
    card.className = isActive ? 'holding-card is-active-farm' : 'holding-card';
    card.innerHTML = buildFarmCardHtml(farms[i], isActive);
    container.appendChild(card);
  }
  const useBtns = container.querySelectorAll('.btn-use-farm');
  for (let i = 0; i < useBtns.length; i++) useBtns[i].addEventListener('click', onUseFarmClick);
  const editBtns = container.querySelectorAll('.btn-edit-farm');
  for (let i = 0; i < editBtns.length; i++) editBtns[i].addEventListener('click', onEditFarmClick);
  const delBtns = container.querySelectorAll('.btn-delete-farm');
  for (let i = 0; i < delBtns.length; i++) delBtns[i].addEventListener('click', onDeleteFarmClick);
}

// Fetches all farms from GET /api/farms and syncs active farm. Input: none. Output: Promise<void>.
async function fetchFarmsList() {
  const container = byId('holdings-cards-container');
  if (!container) return;
  container.innerHTML = '<div style="grid-column: 1 / -1; text-align: center; color: var(--muted); padding: 32px;">Refreshing registered holdings...</div>';
  try {
    const response = await fetch('/api/farms');
    const data = await response.json();
    const farms = (response.ok && data.success && Array.isArray(data.farms)) ? data.farms : [];
    allFarmsList = farms;
    setText('holdings-count-badge', String(farms.length));
    showEl('holdings-empty-state', farms.length === 0);
    if (farms.length === 0) {
      container.innerHTML = '';
      return setActiveFarm(null);
    }
    let active = getActiveFarm();
    active = (active && active.id) ? findFarmById(farms, active.id) : null;
    if (!active && farms.length === 1) active = farms[0];
    setActiveFarm(active);
    renderHoldingsCards(container, farms, active);
  } catch (err) {
    container.innerHTML = '<div style="grid-column: 1 / -1; text-align: center; color: red; padding: 24px;">Failed to load registered holdings.</div>';
  }
}

// Populates the 2-step wizard to edit an existing farm. Input: farm Object. Output: Promise<void>.
async function prefillWizardForEdit(farm) {
  editingFarmId = farm.id;
  setText('tab-register-label', `Edit Farm #${farm.id}`);
  setText('btn-save-farm-text', 'Update Farm');
  showEl('btn-cancel-edit', true, 'inline-block');
  byId('farm-farm-name').value = farm.farm_name || '';
  byId('farm-land-area').value = (farm.land_area && Number(farm.land_area) > 0) ? farm.land_area : '';

  const selState = byId('farm-state');
  const selDistrict = byId('farm-district');
  selState.value = farm.state || '';
  await loadDistrictsDropdown(farm.state, selDistrict);
  selDistrict.value = farm.district || '';
  byId('farm-village').value = farm.village || '';
  resetVillageUi();
  if (farm.state && farm.state.toLowerCase() === 'telangana' && farm.district) await loadTelanganaVillages(farm.district, farm.village || '');
  byId('btn-save-farm').disabled = false;
  switchFarmTab('register');
  goToWizardStep(1);
}

// Confirms and deletes a farm via DELETE /api/farms/{id}. Input: farmId. Output: Promise<void>.
async function deleteFarmById(farmId) {
  if (!confirm(`Are you sure you want to delete Farm #${farmId}?\nThis will remove the farm profile and its saved soil/recommendation records.`)) return;
  try {
    const response = await fetch(`/api/farms/${farmId}`, { method: 'DELETE' });
    const data = await response.json();
    if (!response.ok || !data.success) return alert('Error: ' + (data.error || 'Failed to delete farm'));
    alert(data.message || 'Farm deleted successfully.');
    const active = getActiveFarm();
    if (active && active.id === farmId) setActiveFarm(null);
    fetchFarmsList();
  } catch (err) {
    alert('Failed to delete farm: ' + err.message);
  }
}

// Opens the Register Farm tab. Input: none. Output: none.
function onTabRegisterClick() { switchFarmTab('register'); }

// Opens the Registered Holdings tab. Input: none. Output: none.
function onTabHoldingsClick() { switchFarmTab('holdings'); }

// Validates Step 1 and moves to Step 2. Input: none. Output: none.
function onNextStepClick() { if (validateFarmStep1()) goToWizardStep(2); }

// Moves from Step 2 back to Step 1. Input: none. Output: none.
function onBackStepClick() { goToWizardStep(1); }

// Cancels editing and returns to holdings list. Input: none. Output: none.
function onCancelEditClick() { resetFarmWizard(); switchFarmTab('holdings'); }

// Attaches My Farms page listeners and loads initial states + farms. Input: none. Output: none.
function initFarmsPage() {
  byId('tab-btn-register').addEventListener('click', onTabRegisterClick);
  byId('tab-btn-holdings').addEventListener('click', onTabHoldingsClick);
  byId('btn-empty-register').addEventListener('click', onTabRegisterClick);
  byId('refresh-holdings-btn').addEventListener('click', fetchFarmsList);
  byId('btn-next-step1').addEventListener('click', onNextStepClick);
  byId('btn-back-step2').addEventListener('click', onBackStepClick);
  byId('btn-save-farm').addEventListener('click', saveFarmForm);
  byId('btn-cancel-edit').addEventListener('click', onCancelEditClick);

  loadStatesDropdown(byId('farm-state'));
  byId('farm-state').addEventListener('change', onStateChange);
  byId('farm-district').addEventListener('change', onDistrictChange);
  byId('farm-village-select').addEventListener('change', onVillageSelectChange);
  byId('farm-village-filter').addEventListener('input', filterTelanganaVillages);
  byId('farm-village').addEventListener('input', clearFarmErrors);
  fetchFarmsList();
}

document.addEventListener('DOMContentLoaded', initFarmsPage);
