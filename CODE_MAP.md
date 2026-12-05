# GROW2GAIN_SIMPLE Code Map

Every function in the simplified backend (`db.py`, `ml.py`, `soil_card.py`, `main.py`) and frontend (`public/app.js`, `public/farms.js`, `public/advisory.js`, `public/soil.js`) listed as:
`name` - what it does - input - output - where it is called

---

## Backend

### `db.py` (95 lines)
- `_get_connection()` - Open a new MySQL connection using `.env` settings - none - MySQL connection object - `_run_select`, `execute` in `db.py`
- `_normalize_row(row)` - Convert MySQL `Decimal` and `date`/`datetime` values so JSON serialization works cleanly - `row` (dict or None) - normalized dict or None - `_run_select` in `db.py`
- `_run_select(sql, params, fetch_one)` - Run one `SELECT` query with `%s` placeholders and normalize single or multiple rows - `sql` (str), `params` (tuple or None), `fetch_one` (bool) - dict, list of dicts, or None - `query_all`, `query_one` in `db.py`
- `query_all(sql, params)` - Run a `SELECT` query and return all matching rows - `sql` (str), `params` (tuple or None) - list of dicts - `main.py` (`get_states`, `get_districts`, `get_villages`, `list_farms`)
- `query_one(sql, params)` - Run a `SELECT` query and return the first row or None - `sql` (str), `params` (tuple or None) - dict or None - `test_connection` in `db.py` and `main.py`
- `execute(sql, params)` - Run an `INSERT`, `UPDATE`, or `DELETE` query and commit - `sql` (str), `params` (tuple or None) - tuple `(row_count, last_insert_id)` - `main.py` (`create_farm`, `update_farm`, `delete_farm`, `save_farm_soil`, `delete_farm_soil`)
- `test_connection()` - Verify MySQL is running and reachable at startup - none - None - `main.py` startup

### `ml.py` (160 lines)
- `_unpack_bundle(path, default_features)` - Load one joblib bundle and extract model, features, and classes - `path` (str), `default_features` (list) - `(model, features, classes)` - `load_models` in `ml.py`
- `load_models()` - Load both joblib models, `model_metadata.json`, and `crop_profiles.json` once into memory - none - None - `ml.py` (`predict`, `make_suitability_text`) and `main.py` startup
- `check_out_of_range(input_dict, feature_bounds)` - Check every feature against `valid_min..valid_max` and return `(in_range, reasons)` - `input_dict` (dict), `feature_bounds` (dict) - `(bool, list)` - `predict` in `ml.py`
- `get_stability(model, feature_values, feature_cols, n_trials)` - Perturb inputs by +/-10% across 30 trials (seed 42) and return % matching predictions - `model`, `feature_values` (list), `feature_cols` (list), `n_trials` (int) - float percentage - `predict` in `ml.py`
- `predict(input_data, use_soil)` - Run Model A (`use_soil=False`) or Model B (`use_soil=True`) with range and confidence checks - `input_data` (dict), `use_soil` (bool) - `(result_dict, status_code)` - `_compute_farm_advisory` in `main.py`
- `make_suitability_text(crop_name, weather, soil)` - Build plain-English explanation comparing farm weather/soil to the crop's 5th-95th percentile profile - `crop_name` (str), `weather` (dict), `soil` (dict or None) - suitability string - `get_advisory` in `main.py`

### `soil_card.py` (98 lines)
- `_reject(reason)` - Build a consistent rejection response dictionary - `reason` (str) - `{"ok": False, "reason": reason, ...}` - `read_soil_card` in `soil_card.py`
- `_is_number(value)` - Check that a value is a numeric int or float (excluding bool) - `value` (any) - bool - `read_soil_card` in `soil_card.py`
- `read_soil_card(file_bytes, mime_type)` - Send Soil Health Card image/PDF bytes synchronously to Gemini Vision and validate extracted N, P, K, pH (plus optional OC, EC) against `SOIL_LIMITS` - `file_bytes` (bytes), `mime_type` (str) - extraction dict (`ok`, `values`, `lines`, or `reason`) - `upload_soil_card` in `main.py`

### `main.py` (734 lines)
- `_err(status, msg, **extra)` - Build a standard JSON error response (`{"success": False, "error": msg, ...}`) - `status` (int), `msg` (str), `extra` - `JSONResponse` - `main.py` route handlers and helpers
- `_to_float_or_none(value)` - Parse float or return None when blank, boolean, NaN, or invalid - `value` (any) - float or None - `main.py` (`_valid_nums`, `_validate_farm_input`, `create_farm`, `save_farm_soil`, `_soil_dict_from_row`, `_format_pct`, `_compute_farm_advisory`, `_find_crop_price`)
- `_get_farm_or_err(farm_id, cols)` - Parse `farm_id`, query `farms` table, and return `(fid, farm_row, error_response)` - `farm_id` (str), `cols` (str) - tuple - `update_farm`, `delete_farm`, `save_farm_soil`, `get_farm_soil`, `delete_farm_soil`, `get_advisory`, `get_income` in `main.py`
- `health_check()` - Verify MySQL connectivity and return uptime (`GET /api/health`) - none - JSON health dict - external health monitors
- `get_states()` - Return all distinct Indian states (`GET /api/locations/states`) - none - `{"success": True, "states": [...]}` - `loadStatesDropdown` in `public/app.js`
- `get_districts(state)` - Return districts and center coordinates for a state (`GET /api/locations/districts`) - `state` (str query) - JSON districts dict - `loadDistrictsDropdown` in `public/app.js`
- `get_villages(state, district)` - Return villages and mandals for a Telangana district (`GET /api/locations/villages`) - `state` (str), `district` (str) - JSON villages dict - `loadTelanganaVillages` in `public/farms.js`
- `WeatherError.__init__(self, message, status, detail)` - Store HTTP status and detail text on custom weather fetch exceptions - `message` (str), `status` (int), `detail` (str or None) - None - `fetch_weather_data` in `main.py`
- `_valid_nums(values, allow_negative, min_val)` - Filter weather values to finite floats inside optional limits - `values` (iterable), `allow_negative` (bool), `min_val` (float or None) - list of floats - `_fetch_open_meteo`, `_fetch_nasa_power` in `main.py`
- `_summarize_weather(temps, hums, rains, provider, is_fallback)` - Compute 365-day temperature/humidity averages and monthly rainfall - lists of floats, `provider` (str), `is_fallback` (bool) - weather summary dict - `_fetch_open_meteo`, `_fetch_nasa_power` in `main.py`
- `_fetch_weather_json(url, timeout)` - Perform synchronous HTTP GET request and parse JSON response - `url` (str), `timeout` (float) - dict - `_fetch_open_meteo`, `_fetch_nasa_power` in `main.py`
- `_fetch_open_meteo(lat, lon, start_str, end_str)` - Fetch 365-day averages from Open-Meteo Archive - coordinates and ISO dates - summary dict - `fetch_weather_data` in `main.py`
- `_fetch_nasa_power(lat, lon, start_compact, end_compact)` - Fetch backup 365-day averages from NASA POWER API - coordinates and compact dates - summary dict - `fetch_weather_data` in `main.py`
- `fetch_weather_data(lat, lon)` - Validate India bounds, check 24h `weather_cache`, and fetch live weather if needed - `lat` (float/str), `lon` (float/str) - weather dict - `get_weather`, `_compute_farm_advisory` in `main.py`
- `get_weather(latitude, longitude)` - Serve 365-day weather averages for coordinates (`GET /api/weather`) - `latitude` (str), `longitude` (str) - JSON weather dict - direct API consumers
- `_pick_field(body, existing, key, default)` - Read a request field with fallback to existing farm row on updates - `body` (dict), `existing` (dict or None), `key` (str), `default` - field value - `_validate_farm_input` in `main.py`
- `_validate_farm_input(body, is_update, existing_farm)` - Validate farm name, land area (>0), village, and state/district location - `body` (dict), `is_update` (bool), `existing_farm` (dict or None) - `{"errors": [...], "data": {...}}` - `create_farm`, `update_farm` in `main.py`
- `_enrich_weather_coords(farm)` - Attach computed `weather_lat`, `weather_lon`, and `location_precision` to a farm dict - `farm` (dict) - enriched farm dict - `list_farms`, `_compute_farm_advisory` in `main.py`
- `_core_farm_params(d)` - Build ordered tuple of core farm columns shared by INSERT and UPDATE - `d` (dict) - 13-element tuple - `create_farm`, `update_farm` in `main.py`
- `create_farm(payload)` - Register a new farm plot (`POST /api/farms`) - `payload` (dict) - HTTP 201 JSON farm response - `saveFarmForm` in `public/farms.js`
- `list_farms()` - Return all farms ordered newest first (`GET /api/farms`) - none - JSON farms list - `fetchFarmsList` in `public/farms.js`
- `update_farm(farm_id, payload)` - Update an existing farm plot (`PUT /api/farms/{farm_id}`) - `farm_id` (str), `payload` (dict) - JSON updated farm - `saveFarmForm` in `public/farms.js`
- `delete_farm(farm_id)` - Delete a farm and its related records (`DELETE /api/farms/{farm_id}`) - `farm_id` (str) - JSON status message - `deleteFarmById` in `public/farms.js`
- `_cleanup_expired_reads()` - Remove cached Soil Health Card reads older than 30 minutes - none - None - `upload_soil_card`, `save_farm_soil` in `main.py`
- `_envelope_check(vals_by_param, bounds)` - Compare N, P, K, pH values against Model B `valid_min..valid_max` - `vals_by_param` (dict), `bounds` (dict) - per-nutrient dict - `upload_soil_card`, `get_farm_soil` in `main.py`
- `_soil_dict_from_row(row, include_meta)` - Normalize a `farm_soil` DB row into standard soil JSON fields - `row` (dict), `include_meta` (bool) - normalized soil dict - `get_farm_soil`, `_compute_farm_advisory` in `main.py`
- `upload_soil_card(soil_card_file)` - Read uploaded Soil Health Card file without saving yet (`POST /api/soil/upload`) - `soil_card_file` (UploadFile) - extraction JSON dict - `readUploadedSoilCard` in `public/soil.js`
- `save_farm_soil(farm_id, payload)` - Validate and save N, P, K, pH (plus optional OC, EC, `readId`) against `soil_card.SOIL_LIMITS` to `farm_soil` (`POST /api/farms/{farm_id}/soil`) - `farm_id` (str), `payload` (dict) - saved soil JSON - `saveSoilToFarm` in `public/soil.js`
- `get_farm_soil(farm_id)` - Return saved soil values and Model B bounds for one farm (`GET /api/farms/{farm_id}/soil`) - `farm_id` (str) - saved soil JSON - `loadSoilPage` in `public/soil.js`
- `delete_farm_soil(farm_id)` - Delete saved soil record for a farm (`DELETE /api/farms/{farm_id}/soil`) - `farm_id` (str) - JSON confirmation - `removeSavedSoil` in `public/soil.js`
- `_format_pct(prob)` - Format probability float as display percentage (`<1%` or `X.X%`) - `prob` (float/None) - str - `get_advisory` in `main.py`
- `_tier_message(confidence, in_range)` - Map confidence % (75 / 50 / 35) and range flag to banner wording - `confidence` (float), `in_range` (bool) - str - `get_advisory` in `main.py`
- `_tile_status(val, vmin, vmax)` - Return `Missing`, `In range`, or `Outside training range` for an advisory tile - `val` (float/None), `vmin` (float), `vmax` (float) - str - `get_advisory` in `main.py`
- `_compute_farm_advisory(fid, farm)` - Fetch farm weather and saved soil and run Model A or Model B once - `fid` (int), `farm` (dict) - dict with weather, soil, and ML result - `get_advisory`, `get_income` in `main.py`
- `get_advisory(farm_id)` - Build crop advisory payload from weather, saved soil, and Model A or Model B (`GET /api/advisory/{farm_id}`) - `farm_id` (str) - full advisory JSON dict - `loadAdvisory` in `public/advisory.js`
- `_fetch_mandi_records(state, api_key)` - Fetch live mandi modal prices for one state from `data.gov.in` - `state` (str), `api_key` (str) - `(records_list_or_None, error_msg_or_None)` - `get_income` in `main.py`
- `_find_crop_price(crop_name, farm_district, records, fetch_error)` - Match top-3 crop commodity in state mandi records preferring farm district - `crop_name` (str), `farm_district` (str), `records` (list/None), `fetch_error` (str/None) - price details dict - `get_income` in `main.py`
- `get_income(farm_id)` - Build Top-3 crops with state mandi price and typical yield (`GET /api/income/{farm_id}`) - `farm_id` (str) - JSON farm, yield attribution, and crops list - `loadIncomePage` in `public/advisory.js`
- `serve_index()` - Serve `public/index.html` (`GET /`) - none - `FileResponse` - browser initial load

---

## Frontend

### `public/app.js` (240 lines)
- `byId(id)` - Shortcut for `document.getElementById(id)` - `id` (str) - HTMLElement or null - `app.js`, `farms.js`, `advisory.js`, `soil.js`
- `showEl(id, visible, mode)` - Show or hide an element by ID using optional CSS display value - `id` (str), `visible` (bool), `mode` (str) - none - `app.js`, `farms.js`, `advisory.js`, `soil.js`
- `setText(id, text)` - Safely set `textContent` on an element by ID - `id` (str), `text` (any) - none - `app.js`, `farms.js`, `advisory.js`, `soil.js`
- `escapeHtml(text)` - Escape `&`, `<`, `>`, `"`, `'` for safe HTML strings - `text` (any) - escaped string - `app.js`, `farms.js`, `advisory.js`, `soil.js`
- `getActiveFarm()` - Read active farm object from `localStorage` - none - farm Object or null - `app.js`, `farms.js`, `advisory.js`, `soil.js`
- `setActiveFarm(farm)` - Save or clear active farm in `localStorage` and refresh topbar badge - `farm` (Object or null) - none - `farms.js`
- `updateTopbarFarmBadge()` - Update `#topbar-farm-badge` and `#dash-greeting` from active farm - none - none - `setActiveFarm`, `initAppShell` in `app.js`
- `loadStatesDropdown(selectEl)` - Fetch `/api/locations/states` and populate the state `<select>` - `selectEl` (HTMLSelectElement) - `Promise<void>` - `initFarmsPage` in `farms.js`
- `resetDistrictDropdown(selectEl, message)` - Reset and disable a district `<select>` with placeholder option - `selectEl` (HTMLSelectElement), `message` (str) - none - `loadDistrictsDropdown` in `app.js`
- `loadDistrictsDropdown(stateName, selectEl)` - Fetch `/api/locations/districts` and fill district `<select>` with lat/lon dataset attrs - `stateName` (str), `selectEl` (HTMLSelectElement) - `Promise<void>` - `farms.js` (`onStateChange`, `prefillWizardForEdit`)
- `openMobileDrawer()` - Open the mobile slide-out navigation drawer - none - none - `#mobile-menu-btn` click listener in `initAppShell`
- `closeMobileDrawer()` - Close the mobile slide-out navigation drawer - none - none - `#sidebar-backdrop` click, `handleNavigation`, `handleEscapeKey`, `handleMobileNavClick` in `app.js`
- `updateSharedFarmView(hash)` - Toggle `#shared-no-farm` and `#shared-farm-card` once for `#advisory`, `#soil`, and `#income` - `hash` (str) - none - `handleNavigation` in `app.js`
- `handleNavigation()` - Show active page section matching `window.location.hash` and trigger page loader - none - none - `hashchange` listener and `initAppShell` in `app.js`
- `toggleSidebarCollapse()` - Toggle `sidebar-collapsed` on `document.body` and save to `localStorage` - none - none - `#sidebar-toggle-btn` click listener and `initAppShell`
- `handleEscapeKey(event)` - Close mobile drawer when Escape is pressed - `event` (KeyboardEvent) - none - `document` `keydown` listener in `initAppShell`
- `goToFarmsFromBadge()` - Switch URL hash to `#farms` when `#topbar-farm-badge` is clicked - none - none - `#topbar-farm-badge` click listener in `initAppShell`
- `handleMobileNavClick()` - Close mobile drawer after clicking a sidebar link on narrow screens - none - none - `.sidebar-nav .nav-item` click listeners in `initAppShell`
- `initAppShell()` - Attach shell button, drawer, badge, and hash listeners on load - none - none - `DOMContentLoaded` in `app.js`

### `public/farms.js` (368 lines)
- `switchFarmTab(tabName)` - Switch between `"register"` wizard tab and `"holdings"` list tab - `tabName` (str) - none - `farms.js`
- `goToWizardStep(stepNumber)` - Update wizard stepper nodes and active step content (`1` or `2`) - `stepNumber` (number) - none - `farms.js`
- `clearFarmErrors()` - Clear validation error texts and `.input-has-error` borders - none - none - `farms.js`
- `setFarmError(inputId, errorId, msg)` - Mark one input invalid, display error text, and return null - `inputId`, `errorId`, `msg` (str) - null - `validateFarmStep1`, `buildValidatedFarmPayload` in `farms.js`
- `validateFarmStep1()` - Validate Step 1 farm name (2-100 chars) and land area (`> 0`) - none - boolean - `saveFarmForm`, `onNextStepClick` in `farms.js`
- `resetVillageUi(msg)` - Toggle plain text village input vs Telangana dropdown and reset dropdown options - `msg` (str or undefined) - none - `farms.js`
- `loadTelanganaVillages(districtName, preselect)` - Fetch `/api/locations/villages` for Telangana and fill `#farm-village-select` - `districtName` (str), `preselect` (str) - `Promise<void>` - `onDistrictChange`, `prefillWizardForEdit` in `farms.js`
- `filterTelanganaVillages()` - Filter visible Telangana village options from `#farm-village-filter` text - none - none - `#farm-village-filter` input listener in `initFarmsPage`
- `onStateChange()` - Reload district `<select>` and reset village controls when `#farm-state` changes - none - none - `#farm-state` change listener in `initFarmsPage`
- `onDistrictChange()` - Load Telangana villages if Telangana is chosen when `#farm-district` changes - none - `Promise<void>` - `#farm-district` change listener in `initFarmsPage`
- `onVillageSelectChange()` - Copy selected village into `#farm-village` when `#farm-village-select` changes - none - none - `#farm-village-select` change listener in `initFarmsPage`
- `buildValidatedFarmPayload()` - Validate Step 2 location inputs and return farm JSON payload or null - none - Object or null - `saveFarmForm` in `farms.js`
- `resetFarmWizard()` - Clear form, exit edit mode, and reset wizard to Step 1 - none - none - `saveFarmForm`, `onCancelEditClick` in `farms.js`
- `saveFarmForm(event)` - Submit `POST /api/farms` or `PUT /api/farms/{id}`, sync active farm, and refresh list - `event` (Event) - `Promise<void>` - `#btn-save-farm` click listener in `initFarmsPage`
- `findFarmById(farms, farmId)` - Find one farm object by numeric ID inside an array - `farms` (Array), `farmId` (number) - farm Object or null - `onUseFarmClick`, `onEditFarmClick`, `fetchFarmsList` in `farms.js`
- `buildFarmCardHtml(farm, isActive)` - Build HTML string for one farm holding card - `farm` (Object), `isActive` (bool) - HTML string - `renderHoldingsCards` in `farms.js`
- `onUseFarmClick(event)` - Set clicked card's farm as active and reload list - `event` (Event) - none - `.btn-use-farm` click listeners in `renderHoldingsCards`
- `onEditFarmClick(event)` - Load clicked farm into wizard for editing - `event` (Event) - none - `.btn-edit-farm` click listeners in `renderHoldingsCards`
- `onDeleteFarmClick(event)` - Confirm and delete clicked farm - `event` (Event) - none - `.btn-delete-farm` click listeners in `renderHoldingsCards`
- `renderHoldingsCards(container, farms, active)` - Render farm holding cards and bind explicit Use/Edit/Delete button listeners - `container` (HTMLElement), `farms` (Array), `active` (Object or null) - none - `fetchFarmsList` in `farms.js`
- `fetchFarmsList()` - Fetch `/api/farms`, sync active farm, and render `#holdings-cards-container` - none - `Promise<void>` - `app.js`, `farms.js`, and `#refresh-holdings-btn` click listener
- `prefillWizardForEdit(farm)` - Populate Step 1 & Step 2 fields to edit a farm - `farm` (Object) - `Promise<void>` - `onEditFarmClick` in `farms.js`
- `deleteFarmById(farmId)` - Confirm and delete a farm via `DELETE /api/farms/{id}` - `farmId` (number) - `Promise<void>` - `onDeleteFarmClick` in `farms.js`
- `onTabRegisterClick()` - Open Register Farm tab - none - none - `#tab-btn-register` and `#btn-empty-register` click listeners
- `onTabHoldingsClick()` - Open Registered Holdings tab - none - none - `#tab-btn-holdings` click listener
- `onNextStepClick()` - Validate Step 1 and advance wizard to Step 2 - none - none - `#btn-next-step1` click listener
- `onBackStepClick()` - Return wizard from Step 2 to Step 1 - none - none - `#btn-back-step2` click listener
- `onCancelEditClick()` - Cancel edit mode and return to Registered Holdings tab - none - none - `#btn-cancel-edit` click listener
- `initFarmsPage()` - Wire tab, wizard, button, and dropdown listeners and load states + farms - none - none - `DOMContentLoaded` in `farms.js`

### `public/advisory.js` (269 lines)
- `setPill(id, text, cls)` - Set text and CSS pill class on one badge element by ID - `id` (str), `text` (str), `cls` (str) - none - `advisory.js` and `soil.js`
- `showAdvisoryError(title, message)` - Render error alert on `#advisory` and hide tiles and results - `title` (str), `message` (str) - none - `loadAdvisory` in `advisory.js`
- `renderAdvisoryTiles(tiles)` - Render 7 soil and climate parameter tiles on `#advisory-tiles-grid` - `tiles` (Array) - none - `displayAdvisoryPayload` in `advisory.js`
- `renderAdvisoryAlerts(inRange, reasons)` - Render safeguard out-of-range list when triggered - `inRange` (bool), `reasons` (Array) - none - `renderAdvisoryHero` in `advisory.js`
- `renderAdvisoryHero(data)` - Update `#advisory-crop-hero`, confidence bar, tier message, pills, and safeguard alerts - `data` (Object) - none - `displayAdvisoryPayload` in `advisory.js`
- `renderTop3Cards(top3)` - Render ranked Top 3 crop cards and suitability text into `#advisory-top3-cards` - `top3` (Array) - none - `displayAdvisoryPayload` in `advisory.js`
- `displayAdvisoryPayload(data)` - Display advisory panels after `/api/advisory/{farm_id}` succeeds - `data` (Object) - none - `loadAdvisory` in `advisory.js`
- `loadAdvisory()` - Fetch `GET /api/advisory/{farm_id}` for active farm and update `#advisory` - none - `Promise<void>` - `handleNavigation` in `app.js` and `#advisory-refresh-btn` click listener
- `formatRupees(amount)` - Format a rupee value cleanly using `en-IN` grouping - `amount` (number) - formatted `Rs ...` string - `advisory.js` (`computeRowIncomeText`, `buildPriceCellHtml`)
- `computeRowIncomeText(acres, price, yieldVal)` - Multiply `acres * yieldVal * price` and return rupee text or `--` - `acres`, `price`, `yieldVal` (numbers or null) - str - `onIncomeInputChange`, `renderIncomeTable` in `advisory.js`
- `buildPriceCellHtml(cropItem, rowIdx)` - Build mandi price cell HTML or manual Rs/qtl `<input>` when price is missing - `cropItem` (Object), `rowIdx` (number) - HTML string - `renderIncomeTable` in `advisory.js`
- `buildYieldCellHtml(cropItem, rowIdx)` - Build yield cell HTML or manual qtl/acre `<input>` when yield is missing - `cropItem` (Object), `rowIdx` (number) - HTML string - `renderIncomeTable` in `advisory.js`
- `onIncomeInputChange(event)` - Recalculate one row's estimated income when user types a manual price or yield - `event` (Event) - none - `.income-input` input listeners in `renderIncomeTable`
- `renderIncomeTable(data)` - Render `#income-table-body` and attach `.income-input` listeners - `data` (Object) - none - `loadIncomePage` in `advisory.js`
- `loadIncomePage()` - Fetch `GET /api/income/{farm_id}` for active farm and update `#income` - none - `Promise<void>` - `handleNavigation` in `app.js` and `#income-refresh-btn` click listener
- `initAdvisoryPage()` - Attach `#advisory-refresh-btn` and `#income-refresh-btn` click listeners on page load - none - none - `DOMContentLoaded` in `advisory.js`

### `public/soil.js` (427 lines)
- `setSoilInputsState(isReadOnly, clearValues)` - Toggle read-only mode on all 6 soil inputs and optionally clear them - `isReadOnly` (bool), `clearValues` (bool) - none - `soil.js`
- `setSoilFieldState(key, cls, msg, isInvalid, isOutRange)` - Update feedback message and range/error borders on one nutrient box - `key` (str), `cls` (str), `msg` (str), `isInvalid` (bool), `isOutRange` (bool) - none - `resetSoilUploadForm`, `validateSoilField` in `soil.js`
- `clearSelectedSoilFile()` - Clear chosen card file selection and hide its banner - none - none - `resetSoilUploadForm`, `onClearFileClick` in `soil.js`
- `resetSoilUploadForm()` - Reset Soil Card upload/verification form to initial blank state - none - none - `showSoilView`, `loadSoilPage`, `onEnterManuallyClick`, `#btn-clear-soil` click listener
- `showSoilView(soil, envCheck)` - Switch `#soil` between upload/manual form and saved summary view - `soil` (Object or null), `envCheck` (Object or null) - none - `soil.js`
- `loadSoilPage()` - Fetch `GET /api/farms/{farm_id}/soil` and update envelope bounds and `#soil` view - none - `Promise<void>` - `handleNavigation` in `app.js`
- `updateNutrientBadge(key, val)` - Update provenance pill (`Read from card`, `Edited`, `Entered by farmer`, `Optional`) - `key` (str), `val` (number or null) - none - `validateSoilField` in `soil.js`
- `validateSoilField(key)` - Validate one soil field against hard limits and Model B envelope bounds - `key` (str) - `{allowed, inEnvelope}` - `runSoilVerification` in `soil.js`
- `runSoilVerification()` - Re-validate all 6 fields, toggle warning banner, and update `#btn-save-to-farm` enablement - none - none - input/checkbox/card listeners in `soil.js`
- `handleSoilFileSelection(file)` - Validate file extension (`.pdf`, `.png`, `.jpg`, `.jpeg`) and update `#soil-selected-file` - `file` (File) - none - `onDropzoneDrop`, `onFileInputChange` in `soil.js`
- `showSoilCardRejection(htmlMsg)` - Display card rejection alert and clear cached `readId` - `htmlMsg` (str) - none - `readUploadedSoilCard` in `soil.js`
- `populateCardReadResult(d)` - Populate inputs, engine badge, and matched card lines after card extraction - `d` (Object) - none - `readUploadedSoilCard` in `soil.js`
- `readUploadedSoilCard()` - Post selected file to `POST /api/soil/upload` and handle extraction or rejection - none - `Promise<void>` - `#btn-read-card` click listener in `initSoilPage`
- `buildSoilPayload(n, p, k, ph)` - Build save payload including optional OC, EC, and `readId` - `n`, `p`, `k`, `ph` (numbers) - payload Object - `saveSoilToFarm` in `soil.js`
- `saveSoilToFarm()` - Post verified values to `POST /api/farms/{id}/soil` and show Saved View - none - `Promise<void>` - `#btn-save-to-farm` click listener in `initSoilPage`
- `removeSavedSoil()` - Call `DELETE /api/farms/{id}/soil` and switch back to upload/manual view - none - `Promise<void>` - `#btn-remove-saved-soil` click listener in `initSoilPage`
- `onClearFileClick(event)` - Clear chosen card file when `#btn-clear-file` is clicked - `event` (Event) - none - `#btn-clear-file` click listener in `initSoilPage`
- `onDropzoneClick()` - Trigger hidden `#soil-card-input` click - none - none - `#soil-dropzone` click listener in `initSoilPage`
- `onDropzoneDragOver(event)` - Highlight `#soil-dropzone` during dragover - `event` (DragEvent) - none - `#soil-dropzone` dragover listener in `initSoilPage`
- `onDropzoneDragLeave()` - Remove dragover highlight on dragleave - none - none - `#soil-dropzone` dragleave listener in `initSoilPage`
- `onDropzoneDrop(event)` - Pass dropped file to `handleSoilFileSelection` - `event` (DragEvent) - none - `#soil-dropzone` drop listener in `initSoilPage`
- `onFileInputChange()` - Pass picked file to `handleSoilFileSelection` - none - none - `#soil-card-input` change listener in `initSoilPage`
- `onEditCardValuesClick()` - Unlock card-extracted boxes so values can be edited - none - none - `#btn-edit-card-values` click listener in `initSoilPage`
- `onEnterManuallyClick()` - Switch form into blank manual-entry mode - none - none - `#btn-enter-manually` click listener in `initSoilPage`
- `onEditSavedSoilClick()` - Copy saved N, P, K, pH values back into editable manual mode - none - none - `#btn-edit-saved-soil` click listener in `initSoilPage`
- `initSoilPage()` - Attach explicit listeners for `#soil-dropzone`, buttons, checkbox, and soil inputs on load - none - none - `DOMContentLoaded` in `soil.js`
