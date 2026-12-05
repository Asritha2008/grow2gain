/**
 * advisory.js - Crop Advisory (#advisory) and Estimated Income (#income) page controllers.
 */

let incomeState = { acres: 0, crops: [] };

// Sets text and CSS pill class on one badge element by id. Input: id, text, cls. Output: none.
function setPill(id, text, cls) {
  const el = byId(id);
  if (!el) return;
  el.textContent = text;
  el.className = `pill ${cls}`;
}

// Displays an error message on #advisory and hides tiles and results. Input: title, message. Output: none.
function showAdvisoryError(title, message) {
  const errBox = byId('advisory-weather-error');
  if (errBox) {
    errBox.innerHTML = `<strong>⚠️ ${escapeHtml(title)}:</strong> ${escapeHtml(message)}`;
    errBox.style.display = 'block';
  }
  showEl('advisory-tiles-section', false);
  showEl('advisory-results-container', false);
  showEl('advisory-model-badge', false);
  showEl('advisory-soil-notice', false);
}

// Renders the 7 soil and weather parameter tiles on #advisory. Input: tiles Array. Output: none.
function renderAdvisoryTiles(tiles) {
  const grid = byId('advisory-tiles-grid');
  if (!grid || !Array.isArray(tiles)) return;
  grid.innerHTML = '';
  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    let cls = 'tile-card';
    let badge = '<a href="#soil" class="tile-status-pill tile-status-missing" title="Click to upload Soil Health Card">Missing (Add in Soil Card)</a>';
    if (t.status === 'Missing') cls += ' tile-missing';
    else if (t.status === 'Outside training range') {
      cls += ' tile-amber';
      badge = '<span class="tile-status-pill tile-status-amber">Outside training range</span>';
    } else if (t.status === 'In range') {
      badge = '<span class="tile-status-pill tile-status-in-range">In range</span>';
    }
    const val = (t.value !== null && t.value !== undefined) ? t.value : '--';
    const src = t.source ? escapeHtml(t.source) : 'No recorded data';
    const card = document.createElement('div');
    card.className = cls;
    card.innerHTML = `<div class="tile-label">${escapeHtml(t.label)}</div><div class="tile-value">${escapeHtml(val)}</div>`
      + `<div class="tile-unit">${escapeHtml(t.unit)}</div><div class="tile-source" title="${src}">${src}</div>`
      + `<div style="margin-top: auto;">${badge}</div>`;
    grid.appendChild(card);
  }
}

// Renders safeguard out-of-range alert list when triggered. Input: inRange, reasons. Output: none.
function renderAdvisoryAlerts(inRange, reasons) {
  const alertBox = byId('advisory-alert-box');
  if (!alertBox) return;
  if (!inRange && Array.isArray(reasons) && reasons.length > 0) {
    let html = '<strong>⚠️ Caution - Model Safeguard Triggered:</strong><ul>';
    for (let i = 0; i < reasons.length; i++) html += `<li>${escapeHtml(reasons[i])}</li>`;
    alertBox.innerHTML = html + '</ul>';
    alertBox.style.display = 'block';
  } else {
    alertBox.style.display = 'none';
  }
}

// Updates recommended crop hero, confidence bar, status pills, and alert list. Input: data Object. Output: none.
function renderAdvisoryHero(data) {
  const inRange = Boolean(data.in_range);
  const conf = data.confidence || 0;
  const stab = (data.stability !== undefined) ? data.stability : 0;

  const hero = byId('advisory-crop-hero');
  if (hero) {
    hero.textContent = inRange ? data.recommended_crop : 'Unusual input - no confident recommendation';
    hero.classList.toggle('unusual', !inRange);
  }
  const bar = byId('advisory-confidence-bar');
  if (bar) {
    bar.style.width = `${Math.min(100, Math.max(0, conf))}%`;
    bar.classList.toggle('low', conf < 35 || !inRange);
  }
  const tierEl = byId('advisory-tier-message');
  if (tierEl) {
    tierEl.textContent = data.tier_message;
    tierEl.style.color = (!inRange || conf < 35) ? '#C62828' : (conf >= 75 ? '#2E7D32' : 'var(--primary-dark)');
  }
  setPill('advisory-conf-pill', `Confidence: ${data.confidence_display}`, conf >= 75 ? 'pill-success' : (conf >= 50 ? 'pill-info' : (conf >= 35 ? 'pill-warning' : 'pill-danger')));
  setPill('advisory-stability-pill', `Stability: ${stab}%`, stab >= 75 ? 'pill-info' : 'pill-warning');
  setPill('advisory-range-pill', inRange ? 'In Range (Normal)' : 'Outside Training Range', inRange ? 'pill-success' : 'pill-danger');
  renderAdvisoryAlerts(inRange, data.out_of_range_reasons);
}

// Renders Top-3 crop recommendation cards with match % and suitability text. Input: top3 Array. Output: none.
function renderTop3Cards(top3) {
  const container = byId('advisory-top3-cards');
  if (!container || !Array.isArray(top3)) return;
  container.innerHTML = '';
  for (let i = 0; i < top3.length; i++) {
    const item = top3[i];
    const card = document.createElement('div');
    card.className = 'crop-rec-card';
    card.innerHTML = `<div class="crop-rec-header"><div class="crop-rec-title"><span class="crop-rank-badge">Rank ${escapeHtml(item.rank)}</span>`
      + `<span class="crop-name-text">${escapeHtml(item.crop)}</span></div><span class="crop-match-text">${escapeHtml(item.probability_display)} match</span></div>`
      + `<div class="crop-rec-body"><div class="crop-suitability-line">${escapeHtml(item.suitability)}</div></div>`;
    container.appendChild(card);
  }
}

// Displays advisory panels once GET /api/advisory succeeds. Input: data Object. Output: none.
function displayAdvisoryPayload(data) {
  showEl('advisory-tiles-section', true);
  showEl('advisory-results-container', true);
  setPill('advisory-model-badge', data.model_used, data.model_code === 'model_b' ? 'pill-success' : 'pill-info');
  showEl('advisory-model-badge', true, 'inline-block');
  setText('advisory-soil-notice-text', data.soil_notice || '');
  showEl('advisory-soil-notice', Boolean(data.soil_notice));
  renderAdvisoryTiles(data.tiles);
  renderAdvisoryHero(data);
  renderTop3Cards(data.top_3);
}

// Fetches GET /api/advisory/{farmId} for active farm and updates #advisory. Input: none. Output: Promise<void>.
async function loadAdvisory() {
  const activeFarm = getActiveFarm();
  const hasFarm = Boolean(activeFarm && activeFarm.id);
  showEl('advisory-content', hasFarm);
  if (!hasFarm) return;

  showEl('advisory-weather-error', false);
  showEl('advisory-soil-notice', false);
  showEl('advisory-model-badge', false);
  byId('advisory-tiles-grid').innerHTML = '<div style="grid-column: 1 / -1; text-align: center; color: var(--muted); padding: 24px;">Fetching live weather archive & checking training envelopes...</div>';
  byId('advisory-top3-cards').innerHTML = '<div style="text-align: center; color: var(--muted); padding: 24px;">Analyzing crop suitability...</div>';
  setText('advisory-tier-message', 'Loading recommendations...');

  try {
    const response = await fetch(`/api/advisory/${activeFarm.id}`);
    const data = await response.json();
    if (!response.ok || !data.success) {
      showAdvisoryError('Live Weather Service Unavailable', `${data.error || 'Request failed'}. ${data.detail || 'Weather archive could not be reached.'}`);
      return;
    }
    displayAdvisoryPayload(data);
  } catch (err) {
    showAdvisoryError('Advisory Error', err.message);
  }
}

// --- Estimated Income (#income) ---

// Formats a rupee figure cleanly for display. Input: amount number. Output: string.
function formatRupees(amount) {
  return 'Rs ' + Math.round(amount).toLocaleString('en-IN');
}

// Computes formatted row income from acres, price, and yield. Input: acres, priceVal, yieldVal. Output: string.
function computeRowIncomeText(acres, priceVal, yieldVal) {
  if (!acres || acres <= 0 || priceVal === null || yieldVal === null || priceVal < 0 || yieldVal < 0) return '--';
  return formatRupees(acres * yieldVal * priceVal);
}

// Builds HTML for the mandi price table cell or manual input if missing. Input: cropItem, rowIdx. Output: HTML string.
function buildPriceCellHtml(cropItem, rowIdx) {
  if (cropItem.price !== null && cropItem.price !== undefined) {
    let place = '';
    if (cropItem.market && cropItem.district) {
      place = `${cropItem.market}, ${cropItem.district}`;
    } else if (cropItem.market || cropItem.district) {
      place = cropItem.market || cropItem.district;
    }
    const hint = `${escapeHtml(place || 'Mandi')} • ${escapeHtml(cropItem.arrival_date || 'Latest')}`;
    return `<strong>${formatRupees(cropItem.price)}</strong><div class="income-hint">${hint}</div>`;
  }
  return `<input type="number" id="inc-price-${rowIdx}" class="income-input" data-row="${rowIdx}" min="0" step="any" placeholder="Enter Rs/qtl">`
    + `<div class="income-hint">${escapeHtml(cropItem.price_message || 'Price unavailable')}</div>`;
}

// Builds HTML for the expected yield cell or manual input if missing. Input: cropItem, rowIdx. Output: HTML string.
function buildYieldCellHtml(cropItem, rowIdx) {
  if (cropItem.yield_qtl_per_acre !== null && cropItem.yield_qtl_per_acre !== undefined) {
    return `<strong>${escapeHtml(cropItem.yield_qtl_per_acre)}</strong> qtl/acre<div class="income-hint">ML estimate (historical district average)</div>`;
  }
  return `<input type="number" id="inc-yield-${rowIdx}" class="income-input" data-row="${rowIdx}" min="0" step="any" placeholder="Enter qtl/acre">`
    + `<div class="income-hint">${escapeHtml(cropItem.yield_message || 'Yield unavailable')}</div>`;
}

// Recalculates one crop row's gross income when user types a manual price or yield. Input: event. Output: none.
function onIncomeInputChange(event) {
  const idx = parseInt(event.currentTarget.getAttribute('data-row'), 10);
  const c = incomeState.crops[idx];
  if (!c) return;
  let priceVal = c.price !== null ? Number(c.price) : null;
  let yieldVal = c.yield_qtl_per_acre !== null ? Number(c.yield_qtl_per_acre) : null;
  const pInp = byId(`inc-price-${idx}`);
  const yInp = byId(`inc-yield-${idx}`);
  if (pInp) priceVal = (pInp.value.trim() !== '' && !isNaN(parseFloat(pInp.value))) ? parseFloat(pInp.value) : null;
  if (yInp) yieldVal = (yInp.value.trim() !== '' && !isNaN(parseFloat(yInp.value))) ? parseFloat(yInp.value) : null;
  setText(`inc-total-${idx}`, computeRowIncomeText(incomeState.acres, priceVal, yieldVal));
}

// Renders the Top-3 income table and binds one input listener per manual input box. Input: data Object. Output: none.
function renderIncomeTable(data) {
  const farm = data.farm || {};
  const acres = parseFloat(farm.land_area || 0);
  const crops = Array.isArray(data.crops) ? data.crops : [];
  incomeState = { acres: isNaN(acres) ? 0 : acres, crops: crops };

  setText('income-farm-summary', `${farm.farm_name || 'Active Farm'} — ${incomeState.acres > 0 ? incomeState.acres + ' acres' : 'Land area missing'}`);
  setText('income-status-text', `Recommendations via ${data.model_used || 'ML model'}`);
  showEl('income-no-area', incomeState.acres <= 0);

  const tbody = byId('income-table-body');
  tbody.innerHTML = '';
  for (let i = 0; i < crops.length; i++) {
    const c = crops[i];
    const row = document.createElement('tr');
    const initTotal = computeRowIncomeText(incomeState.acres, c.price, c.yield_qtl_per_acre);
    row.innerHTML = `<td><strong>${escapeHtml(c.crop)}</strong><div class="income-hint">Rank ${escapeHtml(c.rank)} (${escapeHtml(c.probability_display)} match)</div></td>`
      + `<td>${buildPriceCellHtml(c, i)}</td>`
      + `<td>${buildYieldCellHtml(c, i)}</td>`
      + `<td><strong id="inc-total-${i}">${escapeHtml(initTotal)}</strong></td>`;
    tbody.appendChild(row);
  }
  const inputs = tbody.querySelectorAll('.income-input');
  for (let i = 0; i < inputs.length; i++) inputs[i].addEventListener('input', onIncomeInputChange);
}

// Fetches GET /api/income/{farmId} for active farm and updates the #income table. Input: none. Output: Promise<void>.
async function loadIncomePage() {
  const activeFarm = getActiveFarm();
  const hasFarm = Boolean(activeFarm && activeFarm.id);
  showEl('income-content', hasFarm);
  if (!hasFarm) return;

  showEl('income-error', false);
  showEl('income-no-area', false);
  setText('income-farm-summary', activeFarm.farm_name || `Farm #${activeFarm.id}`);
  setText('income-status-text', 'Loading top 3 crops, mandi prices, and typical yields...');
  byId('income-table-body').innerHTML = '<tr><td colspan="4" style="text-align:center;color:var(--muted);">Loading estimates...</td></tr>';

  try {
    const response = await fetch(`/api/income/${activeFarm.id}`);
    const data = await response.json();
    if (!response.ok || !data.success) {
      byId('income-error').innerHTML = `<strong>⚠️ Error:</strong> ${escapeHtml(data.error || 'Failed to load income estimates.')}`;
      showEl('income-error', true);
      byId('income-table-body').innerHTML = '';
      return;
    }
    renderIncomeTable(data);
  } catch (err) {
    byId('income-error').innerHTML = `<strong>⚠️ Network Error:</strong> ${escapeHtml(err.message)}`;
    showEl('income-error', true);
    byId('income-table-body').innerHTML = '';
  }
}

// Attaches Refresh button listeners for Advisory and Income pages on load. Input: none. Output: none.
function initAdvisoryPage() {
  const advRefresh = byId('advisory-refresh-btn');
  if (advRefresh) advRefresh.addEventListener('click', loadAdvisory);
  const incRefresh = byId('income-refresh-btn');
  if (incRefresh) incRefresh.addEventListener('click', loadIncomePage);
}

document.addEventListener('DOMContentLoaded', initAdvisoryPage);
