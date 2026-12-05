/**
 * app.js - Shared DOM helpers, active farm state, navigation, and state/district dropdowns.
 */

const ACTIVE_FARM_KEY = 'grow2gain_active_farm';
const SIDEBAR_KEY = 'grow2gain_sidebar_collapsed';
const ROUTES = {
  '#dashboard': { id: 'dashboard', title: 'Dashboard' },
  '#farms': { id: 'farms', title: 'My Farms' },
  '#advisory': { id: 'advisory', title: 'Crop Advisory' },
  '#soil': { id: 'soil', title: 'Soil Card Recommendation' },
  '#income': { id: 'income', title: 'Estimated Income' }
};

// Returns the element with the given HTML id. Input: id. Output: element or null.
function byId(id) {
  return document.getElementById(id);
}

// Shows or hides an element by id using optional CSS display mode. Input: id, visible, mode. Output: none.
function showEl(id, visible, mode) {
  const el = byId(id);
  if (el) el.style.display = visible ? (mode || 'block') : 'none';
}

// Sets textContent on an element by id if it exists. Input: id, text. Output: none.
function setText(id, text) {
  const el = byId(id);
  if (el) el.textContent = text;
}

// Escapes special HTML characters so strings render safely inside HTML. Input: text. Output: safe string.
function escapeHtml(text) {
  if (text === null || text === undefined) return '';
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Reads active farm object from localStorage. Input: none. Output: farm Object or null.
function getActiveFarm() {
  try {
    const raw = localStorage.getItem(ACTIVE_FARM_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (err) {
    return null;
  }
}

// Saves or clears active farm in localStorage and updates topbar badge. Input: farm Object or null. Output: none.
function setActiveFarm(farm) {
  try {
    if (farm && farm.id) localStorage.setItem(ACTIVE_FARM_KEY, JSON.stringify(farm));
    else localStorage.removeItem(ACTIVE_FARM_KEY);
  } catch (err) {
    console.warn('[ActiveFarm] Storage error:', err);
  }
  updateTopbarFarmBadge();
}

// Updates the topbar farm badge and dashboard greeting from active farm. Input: none. Output: none.
function updateTopbarFarmBadge() {
  const badge = byId('topbar-farm-badge');
  const farm = getActiveFarm();
  const label = (farm && farm.id) ? (farm.farmer_name || farm.farm_name) : null;
  if (badge) {
    const span = badge.querySelector('span');
    if (span) span.textContent = label || 'Welcome';
    badge.classList.toggle('has-active-farm', Boolean(label));
    badge.setAttribute('title', label ? `Active Farm: ${label} (Click to manage)` : 'No active farm selected (Click to choose or register)');
  }
  setText('dash-greeting', label ? `Welcome, ${label}` : 'Welcome');
}

// Fetches all Indian states from the API and fills the state <select>. Input: selectEl. Output: Promise<void>.
async function loadStatesDropdown(selectEl) {
  if (!selectEl) return;
  try {
    const response = await fetch('/api/locations/states');
    const data = await response.json();
    if (!response.ok || !data.success || !Array.isArray(data.states)) return;
    selectEl.innerHTML = '<option value="">-- Select State --</option>';
    for (let i = 0; i < data.states.length; i++) {
      const opt = document.createElement('option');
      opt.value = data.states[i];
      opt.textContent = data.states[i];
      selectEl.appendChild(opt);
    }
  } catch (err) {
    console.error('Error loading states:', err);
  }
}

// Resets and disables a district <select> with one placeholder message. Input: selectEl, message. Output: none.
function resetDistrictDropdown(selectEl, message) {
  if (!selectEl) return;
  selectEl.innerHTML = `<option value="">${escapeHtml(message)}</option>`;
  selectEl.disabled = true;
}

// Fetches districts for a state and adds lat/lon coordinates to options. Input: stateName, selectEl. Output: Promise<void>.
async function loadDistrictsDropdown(stateName, selectEl) {
  if (!selectEl) return;
  if (!stateName) return resetDistrictDropdown(selectEl, '-- Select State First --');
  resetDistrictDropdown(selectEl, 'Loading districts...');
  try {
    const response = await fetch(`/api/locations/districts?state=${encodeURIComponent(stateName)}`);
    const data = await response.json();
    if (!response.ok || !data.success || !Array.isArray(data.districts)) {
      return resetDistrictDropdown(selectEl, 'Error loading districts');
    }
    selectEl.innerHTML = '<option value="">-- Select District --</option>';
    for (let i = 0; i < data.districts.length; i++) {
      const opt = document.createElement('option');
      opt.value = data.districts[i].district;
      opt.textContent = data.districts[i].district;
      opt.dataset.lat = data.districts[i].latitude;
      opt.dataset.lon = data.districts[i].longitude;
      selectEl.appendChild(opt);
    }
    selectEl.disabled = false;
  } catch (err) {
    resetDistrictDropdown(selectEl, 'Error loading districts');
  }
}

// Opens the mobile slide-out navigation drawer. Input: none. Output: none.
function openMobileDrawer() {
  document.body.classList.add('sidebar-mobile-open');
  const btn = byId('mobile-menu-btn');
  if (btn) btn.setAttribute('aria-expanded', 'true');
}

// Closes the mobile slide-out navigation drawer. Input: none. Output: none.
function closeMobileDrawer() {
  document.body.classList.remove('sidebar-mobile-open');
  const btn = byId('mobile-menu-btn');
  if (btn) btn.setAttribute('aria-expanded', 'false');
}

// Updates the shared no-farm banner and active-farm header for Advisory, Soil, and Income pages. Input: hash. Output: none.
function updateSharedFarmView(hash) {
  if (hash === '#dashboard' || hash === '#farms') {
    showEl('shared-no-farm', false);
    showEl('shared-farm-card', false);
    return;
  }
  const farm = getActiveFarm();
  const hasFarm = Boolean(farm && farm.id);
  showEl('shared-no-farm', !hasFarm);
  showEl('shared-farm-card', hasFarm);
  if (!hasFarm) return;

  setText('shared-farm-name', farm.farm_name || `Farm #${farm.id}`);
  const area = (farm.land_area && Number(farm.land_area) > 0) ? `${farm.land_area} acres` : 'Area not set';
  const useV = farm.location_precision === 'village' && farm.village_lat;
  const lat = parseFloat(useV ? farm.village_lat : (farm.latitude || 0)).toFixed(4);
  const lon = parseFloat(useV ? farm.village_lon : (farm.longitude || 0)).toFixed(4);
  setText('shared-farm-meta', `${area} • ${farm.village || 'N/A'}, ${farm.district || 'N/A'}, ${farm.state || 'N/A'} (${lat}, ${lon})`);
}

// Updates visible page section, sidebar highlight, and loads page data for URL hash. Input: none. Output: none.
function handleNavigation() {
  let hash = window.location.hash.toLowerCase().trim();
  if (!ROUTES[hash]) {
    hash = '#dashboard';
    if (window.location.hash !== '#dashboard') {
      window.location.hash = '#dashboard';
      return;
    }
  }
  const route = ROUTES[hash];
  setText('page-title', route.title);
  document.title = `GROW2GAIN - ${route.title}`;
  const views = document.querySelectorAll('.page-view');
  for (let i = 0; i < views.length; i++) views[i].classList.toggle('active', views[i].id === route.id);

  const navs = document.querySelectorAll('.sidebar-nav .nav-item');
  for (let i = 0; i < navs.length; i++) {
    const active = navs[i].getAttribute('href') === hash;
    navs[i].classList.toggle('active', active);
    if (active) navs[i].setAttribute('aria-current', 'page');
    else navs[i].removeAttribute('aria-current');
  }
  updateSharedFarmView(hash);
  if (hash === '#farms' && typeof fetchFarmsList === 'function') fetchFarmsList();
  else if (hash === '#advisory' && typeof loadAdvisory === 'function') loadAdvisory();
  else if (hash === '#soil' && typeof loadSoilPage === 'function') loadSoilPage();
  else if (hash === '#income' && typeof loadIncomePage === 'function') loadIncomePage();
  closeMobileDrawer();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// Toggles collapsed sidebar state and stores it in localStorage. Input: none. Output: none.
function toggleSidebarCollapse() {
  const collapsed = document.body.classList.toggle('sidebar-collapsed');
  localStorage.setItem(SIDEBAR_KEY, collapsed ? 'true' : 'false');
  const btn = byId('sidebar-toggle-btn');
  if (btn) {
    btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    btn.setAttribute('title', collapsed ? 'Expand sidebar' : 'Collapse sidebar');
  }
}

// Closes the mobile drawer when Escape is pressed. Input: event. Output: none.
function handleEscapeKey(event) {
  if (event.key === 'Escape' && document.body.classList.contains('sidebar-mobile-open')) closeMobileDrawer();
}

// Navigates to My Farms when clicking the topbar farm badge. Input: none. Output: none.
function goToFarmsFromBadge() {
  window.location.hash = '#farms';
}

// Closes the mobile drawer after clicking a sidebar link on mobile screens. Input: none. Output: none.
function handleMobileNavClick() {
  if (window.innerWidth <= 768) closeMobileDrawer();
}

// Attaches shell button, drawer, and hash navigation listeners on load. Input: none. Output: none.
function initAppShell() {
  if (localStorage.getItem(SIDEBAR_KEY) === 'true') toggleSidebarCollapse();
  const toggleBtn = byId('sidebar-toggle-btn');
  const mobileBtn = byId('mobile-menu-btn');
  const backdrop = byId('sidebar-backdrop');
  const badge = byId('topbar-farm-badge');
  if (toggleBtn) toggleBtn.addEventListener('click', toggleSidebarCollapse);
  if (mobileBtn) mobileBtn.addEventListener('click', openMobileDrawer);
  if (backdrop) backdrop.addEventListener('click', closeMobileDrawer);
  if (badge) {
    badge.style.cursor = 'pointer';
    badge.addEventListener('click', goToFarmsFromBadge);
  }
  const navs = document.querySelectorAll('.sidebar-nav .nav-item');
  for (let i = 0; i < navs.length; i++) navs[i].addEventListener('click', handleMobileNavClick);
  document.addEventListener('keydown', handleEscapeKey);
  window.addEventListener('hashchange', handleNavigation);
  updateTopbarFarmBadge();
  handleNavigation();
}

document.addEventListener('DOMContentLoaded', initAppShell);
