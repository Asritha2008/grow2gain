"""
main.py - Simplified FastAPI backend for GROW2GAIN (MySQL + ML + Weather + Soil Card + Income).
"""

from datetime import date, timedelta
import math
import os
import secrets
import time
from fastapi import Body, FastAPI, File, Query, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
import httpx

import db
import ml
import soil_card

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PUBLIC_DIR = os.path.join(BASE_DIR, "public")
START_TIME = time.time()

db.test_connection()
ml.load_models()

app = FastAPI(title="GROW2GAIN Simple API", docs_url=None, redoc_url=None, openapi_url=None)

WEATHER_CACHE_TTL_SEC = 24 * 60 * 60
READ_CACHE_TTL_SEC = 30 * 60
ALLOWED_SOIL_EXTS = {".pdf", ".png", ".jpg", ".jpeg"}
MAX_SOIL_BYTES = 10 * 1024 * 1024

weather_cache = {}
soil_read_cache = {}

FEATURE_UNITS = {"N": "kg/ha", "P": "kg/ha", "K": "kg/ha", "ph": "pH", "temperature": "°C", "humidity": "%", "rainfall": "mm/month"}
REQUIRED_SOIL = (("N", "n", "N", "Nitrogen (N)"), ("P", "p", "P", "Phosphorus (P)"), ("K", "k", "K", "Potassium (K)"), ("ph", "ph", "pH", "Soil pH"))
OPTIONAL_SOIL = (("oc", "OC", "Organic Carbon (OC)"), ("ec", "EC", "Electrical Conductivity (EC)"))

# Commodity names for live data.gov.in Agmarknet queries
CROP_MAP = {
    "rice": ["Paddy(Common)", "Paddy(Fine/Superfine/Grade A)"],
    "maize": ["Maize"],
    "chickpea": ["Bengal Gram(Gram)(Whole)"],
    "pigeonpeas": ["Red gram/Arhar/Tur(whole)"],
    "mungbean": ["Green Gram(Moong)(Whole)"],
    "blackgram": ["Black Gram(Urd Beans)(Whole)"],
    "lentil": ["Lentil(Masur)(Whole)"],
    "banana": ["Banana - Green"],
    "mango": ["Mango"],
    "grapes": ["Grapes"],
    "watermelon": ["Water Melon"],
    "muskmelon": ["Karbuja(Musk Melon)"],
    "apple": ["Apple"],
    "orange": ["Orange"],
    "papaya": ["Papaya"],
    "pomegranate": ["Pomegranate"],
    "coconut": ["Coconut"],
    "coffee": ["Coffee"],
    "cotton": ["Cotton"],
}

# ML estimate from third-party district data; government source not verified (all_india typical quintals/acre)
CROP_YIELD = {
    "banana": 114.1, "blackgram": 1.99, "chickpea": 3.21, "lentil": 2.53,
    "maize": 8.84, "mango": 17.97, "mothbeans": 1.43, "mungbean": 1.63, "pigeonpeas": 2.56,
}

CROP_YIELD_REASONS = {
    "apple": "Not enough yield data for the model.",
    "coconut": "Yield data is counted in nuts, not quintals.",
    "coffee": "Not enough yield data for the model.",
    "cotton": "Yield data is cotton lint in bales; mandi price is for unginned cotton.",
    "grapes": "Not enough yield data for the model.",
    "jute": "Yield data is counted in bales, not quintals.",
    "kidneybeans": "Not enough yield data for the model.",
    "muskmelon": "Not enough yield data for the model.",
    "orange": "Not enough yield data for the model.",
    "papaya": "Not enough yield data for the model.",
    "pomegranate": "Not enough yield data for the model.",
    "rice": "Yield data and mandi price are for different forms (rice and paddy).",
    "watermelon": "Not enough yield data for the model.",
}


def _err(status, msg, **extra):
    """Build a standard JSON error response."""
    return JSONResponse(status_code=status, content={"success": False, "error": msg, **extra})


def _to_float_or_none(value):
    """Parse float or return None when blank, boolean, NaN, or invalid."""
    if value is None or value == "" or isinstance(value, bool):
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    return None if (math.isnan(num) or math.isinf(num)) else num


def _get_farm_or_err(farm_id, cols="*"):
    """Parse farm_id, query farms table, and return (fid, farm_row, error_response)."""
    try:
        fid = int(farm_id)
    except ValueError:
        return None, None, _err(400, "Invalid farm ID.")
    try:
        farm = db.query_one(f"SELECT {cols} FROM farms WHERE id = %s", (fid,))
    except Exception as exc:
        return None, None, _err(500, f"Database error verifying farm: {exc}")
    if not farm:
        return None, None, _err(404, "Farm not found.")
    return fid, farm, None


# --- Health and Locations ---

@app.get("/api/health")
def health_check():
    """Verify MySQL connectivity and report uptime."""
    try:
        row = db.query_one("SELECT 1 AS ok")
        if not row or row.get("ok") != 1:
            raise RuntimeError("SELECT 1 check failed")
        return {"status": "healthy", "database": "MySQL", "uptime": round(time.time() - START_TIME, 3)}
    except Exception as exc:
        return JSONResponse(status_code=503, content={"status": "unhealthy", "database": "MySQL", "error": str(exc)})


@app.get("/api/locations/states")
def get_states():
    """Return all distinct Indian states from the locations table."""
    try:
        rows = db.query_all("SELECT DISTINCT state FROM locations ORDER BY state ASC")
        return {"success": True, "states": [r["state"] for r in rows]}
    except Exception as exc:
        return _err(500, f"Failed to fetch states from database: {exc}")


@app.get("/api/locations/districts")
def get_districts(state: str = Query(default=None)):
    """Return all districts and coordinates for the requested state."""
    if not state:
        return _err(400, "State parameter is required.")
    try:
        rows = db.query_all("SELECT district, latitude, longitude FROM locations WHERE state = %s ORDER BY district ASC", (state,))
        return {"success": True, "state": state, "districts": rows}
    except Exception as exc:
        return _err(500, f"Failed to fetch districts: {exc}")


@app.get("/api/locations/villages")
def get_villages(state: str = Query(default=None), district: str = Query(default=None)):
    """Return villages and mandals for a Telangana district."""
    if not state or state.strip().lower() != "telangana":
        return _err(400, "State parameter must be Telangana for village dropdown.")
    if not district or not district.strip():
        return _err(400, "District parameter is required.")
    clean_district = district.strip()
    try:
        if not db.query_one("SELECT 1 AS ok FROM locations WHERE state = 'Telangana' AND district = %s LIMIT 1", (clean_district,)):
            return _err(400, f"Unknown district '{clean_district}' for Telangana.")
        rows = db.query_all("SELECT village, mandal FROM telangana_villages WHERE district = %s ORDER BY village ASC, mandal ASC", (clean_district,))
        villages = [{"village": r["village"], "mandal": r["mandal"]} for r in rows]
        resp = {"success": True, "state": "Telangana", "district": clean_district, "count": len(villages), "villages": villages}
        if not villages:
            resp["message"] = "No villages found for the specified district."
        return resp
    except Exception as exc:
        return _err(500, f"Failed to fetch villages: {exc}")


# --- Weather ---

class WeatherError(Exception):
    """Exception carrying HTTP status code and optional detail text."""

    def __init__(self, message, status=500, detail=None):
        super().__init__(message)
        self.message = message
        self.status = status
        self.detail = detail


def _valid_nums(values, allow_negative=True, min_val=None):
    """Filter a weather series to finite numeric floats within optional limits."""
    out = []
    for val in values or ():
        num = _to_float_or_none(val)
        if num is None or (not allow_negative and num < 0) or (min_val is not None and num <= min_val):
            continue
        out.append(num)
    return out


def _summarize_weather(temps, hums, rains, provider, is_fallback):
    """Compute 365-day mean temperature/humidity and monthly rainfall summary."""
    days_used = min(len(temps), len(hums), len(rains))
    if days_used < 330:
        raise RuntimeError(f"Insufficient daily observations from {provider}: days_used = {days_used} (minimum required: 330)")
    total_rain = sum(rains)
    return {
        "temperature": round(sum(temps) / len(temps), 2),
        "humidity": round(sum(hums) / len(hums), 2),
        "rainfall": round(total_rain / (days_used / 30.4375), 2),
        "rainfall_total_mm": round(total_rain, 2),
        "days_used": days_used,
        "provider": provider,
        "is_fallback": is_fallback,
    }


def _fetch_weather_json(url, timeout):
    """Perform a synchronous GET request for weather JSON data."""
    res = httpx.get(url, headers={"User-Agent": "CropRecommendationSystem/1.0"}, timeout=timeout)
    res.raise_for_status()
    return res.json()


def _fetch_open_meteo(lat, lon, start_str, end_str):
    """Fetch 365-day weather averages from Open-Meteo Archive."""
    if os.getenv("WEATHER_TEST_FAIL", "") in ("openmeteo", "both"):
        raise RuntimeError("Test-switch simulation: Open-Meteo Archive failure injected via WEATHER_TEST_FAIL")
    url = f"https://archive-api.open-meteo.com/v1/archive?latitude={lat}&longitude={lon}&start_date={start_str}&end_date={end_str}&daily=temperature_2m_mean,relative_humidity_2m_mean,precipitation_sum&timezone=auto"
    daily = _fetch_weather_json(url, 7.0).get("daily")
    if not isinstance(daily, dict):
        raise RuntimeError("Open-Meteo Archive returned invalid daily data structure")
    return _summarize_weather(_valid_nums(daily.get("temperature_2m_mean")), _valid_nums(daily.get("relative_humidity_2m_mean")), _valid_nums(daily.get("precipitation_sum")), "Open-Meteo Archive API", False)


def _fetch_nasa_power(lat, lon, start_compact, end_compact):
    """Fetch backup 365-day daily weather averages from NASA POWER API."""
    if os.getenv("WEATHER_TEST_FAIL", "") == "both":
        raise RuntimeError("Test-switch simulation: NASA POWER failure injected via WEATHER_TEST_FAIL")
    url = f"https://power.larc.nasa.gov/api/temporal/daily/point?parameters=T2M,RH2M,PRECTOTCORR&community=AG&longitude={lon}&latitude={lat}&start={start_compact}&end={end_compact}&format=JSON"
    data = _fetch_weather_json(url, 9.0)
    params = ((data.get("properties") or {}).get("parameter")) if isinstance(data, dict) else None
    if not isinstance(params, dict):
        raise RuntimeError("NASA POWER response missing parameters")
    return _summarize_weather(_valid_nums((params.get("T2M") or {}).values(), min_val=-900), _valid_nums((params.get("RH2M") or {}).values(), allow_negative=False), _valid_nums((params.get("PRECTOTCORR") or {}).values(), allow_negative=False), "NASA POWER API (Backup)", True)


def fetch_weather_data(lat, lon):
    """Validate India coordinates, check 24h cache, and return 365-day climate averages."""
    if lat is None or lon is None or str(lat).strip() == "" or str(lon).strip() == "":
        raise WeatherError("Latitude and Longitude parameters are required.", status=400)
    num_lat, num_lon = _to_float_or_none(lat), _to_float_or_none(lon)
    if num_lat is None or num_lon is None:
        raise WeatherError("Latitude and Longitude must be valid numbers.", status=400)
    if num_lat < 6.0 or num_lat > 38.0 or num_lon < 68.0 or num_lon > 98.0:
        raise WeatherError("Coordinates outside India bounds. Latitude must be between 6 and 38, and longitude between 68 and 98.", status=400)

    cache_key = f"{num_lat:.2f}_{num_lon:.2f}"
    cached = weather_cache.get(cache_key)
    if cached and (time.time() - cached["ts"] < WEATHER_CACHE_TTL_SEC):
        return {**cached["data"], "latitude": num_lat, "longitude": num_lon, "cached": True}

    end_dt = date.today() - timedelta(days=7)
    start_dt = end_dt - timedelta(days=364)
    start_str, end_str = start_dt.isoformat(), end_dt.isoformat()
    try:
        w = _fetch_open_meteo(num_lat, num_lon, start_str, end_str)
    except Exception as om_exc:
        try:
            w = _fetch_nasa_power(num_lat, num_lon, start_str.replace("-", ""), end_str.replace("-", ""))
        except Exception as nasa_exc:
            raise WeatherError(
                "Live weather service unavailable", status=503,
                detail=f"Both Open-Meteo Archive ({om_exc}) and NASA POWER ({nasa_exc}) failed to retrieve weather data.",
            )

    payload = {**w, "window_start": start_str, "window_end": end_str, "latitude": num_lat, "longitude": num_lon, "cached": False, "rainfall_basis": "average mm per month over the window"}
    weather_cache[cache_key] = {"ts": time.time(), "data": payload}
    return payload


@app.get("/api/weather")
def get_weather(latitude: str = Query(default=None), longitude: str = Query(default=None)):
    """Return 365-day weather averages for given coordinates."""
    try:
        return {"success": True, **fetch_weather_data(latitude, longitude)}
    except WeatherError as exc:
        return _err(exc.status, exc.message, **({"detail": exc.detail} if exc.detail else {}))
    except Exception as exc:
        return _err(500, str(exc))


# --- Farms ---

def _pick_field(body, existing, key, default=None):
    """Read a request value, falling back to existing farm row on updates."""
    if key in body and body[key] is not None:
        return body[key]
    return existing.get(key) if existing is not None else default


def _validate_farm_input(body, is_update=False, existing_farm=None):
    """Validate farm_name, land_area (>0), village, and state/district location."""
    existing = existing_farm if is_update else None
    errors, clean = [], {}
    for key, max_len, msg in (("farm_name", 150, "Farm name is required and must be between 2 and 150 characters."), ("village", 100, "Village must be between 2 and 100 characters.")):
        val = str(_pick_field(body, existing, key, "")).strip()
        if len(val) < 2 or len(val) > max_len:
            errors.append(msg)
        clean[key] = val

    parsed_area = _to_float_or_none(body["land_area"] if "land_area" in body else (existing.get("land_area") if existing else None))
    if parsed_area is None or parsed_area <= 0:
        errors.append("Land area (acres) is required and must be greater than 0.")

    state = str(body.get("state") or (existing.get("state") if existing else "")).strip()
    district = str(body.get("district") or (existing.get("district") if existing else "")).strip()
    lat, lon = 0.0, 0.0
    if not is_update or body.get("state") or body.get("district"):
        if not state or not district:
            errors.append("State and district are required.")
        else:
            loc = db.query_one("SELECT latitude, longitude FROM locations WHERE state = %s AND district = %s LIMIT 1", (state, district))
            if not loc:
                errors.append(f"District '{district}' in state '{state}' not found in locations table.")
            else:
                lat, lon = float(loc["latitude"]), float(loc["longitude"])
    elif existing:
        lat, lon = float(existing.get("latitude") or 0), float(existing.get("longitude") or 0)

    out = {"village": clean["village"], "farm_name": clean["farm_name"], "state": state, "district": district, "latitude": lat, "longitude": lon, "village_lat": lat, "village_lon": lon, "location_precision": "district", "land_area": parsed_area}
    for key in ("farmer_name", "phone", "tenure"):
        raw = _pick_field(body, existing, key)
        out[key] = (str(raw).strip() or None) if raw else None
    return {"errors": errors, "data": out}


def _enrich_weather_coords(farm):
    """Attach computed weather_lat, weather_lon, and location_precision to a farm dict."""
    precision = farm.get("location_precision") or ("village" if farm.get("village_lat") else "district")
    use_village = precision == "village" and farm.get("village_lat") is not None and farm.get("village_lon") is not None
    w_lat = float(farm["village_lat"] if use_village else farm["latitude"])
    w_lon = float(farm["village_lon"] if use_village else farm["longitude"])
    return {**farm, "location_precision": precision, "weather_lat": w_lat, "weather_lon": w_lon}


def _core_farm_params(d):
    """Return ordered column tuple shared by farm INSERT and UPDATE queries."""
    return (d["farmer_name"], d["phone"], d["village"], d["land_area"], d["farm_name"], d["state"], d["district"], d["latitude"], d["longitude"], d["village_lat"], d["village_lon"], d["location_precision"], d["tenure"])


@app.post("/api/farms")
def create_farm(payload: dict = Body(default_factory=dict)):
    """Register a new farm plot."""
    try:
        check = _validate_farm_input(payload, is_update=False)
        if check["errors"]:
            return _err(400, " ".join(check["errors"]))
        sql = "INSERT INTO farms (farmer_name, phone, village, land_area, farm_name, state, district, latitude, longitude, village_lat, village_lon, location_precision, tenure) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)"
        _, farm_id = db.execute(sql, _core_farm_params(check["data"]))
        return JSONResponse(status_code=201, content={"success": True, "message": "Farm registered successfully!", "farm_id": farm_id, "farm": db.query_one("SELECT * FROM farms WHERE id = %s", (farm_id,))})
    except Exception as exc:
        return _err(500, f"Database error creating farm: {exc}")


@app.get("/api/farms")
def list_farms():
    """Return all registered farms ordered newest first."""
    try:
        farms = [_enrich_weather_coords(r) for r in db.query_all("SELECT * FROM farms ORDER BY id DESC")]
        return {"success": True, "count": len(farms), "farms": farms}
    except Exception as exc:
        return _err(500, f"Database error fetching farms: {exc}")


@app.put("/api/farms/{farm_id}")
def update_farm(farm_id: str, payload: dict = Body(default_factory=dict)):
    """Update an existing farm plot."""
    fid, existing, err = _get_farm_or_err(farm_id)
    if err:
        return err
    try:
        check = _validate_farm_input(payload, is_update=True, existing_farm=existing)
        if check["errors"]:
            return _err(400, " ".join(check["errors"]))
        sql = "UPDATE farms SET farmer_name=%s, phone=%s, village=%s, land_area=%s, farm_name=%s, state=%s, district=%s, latitude=%s, longitude=%s, village_lat=%s, village_lon=%s, location_precision=%s, tenure=%s WHERE id=%s"
        db.execute(sql, _core_farm_params(check["data"]) + (fid,))
        return {"success": True, "message": "Farm details updated successfully!", "farm": db.query_one("SELECT * FROM farms WHERE id = %s", (fid,))}
    except Exception as exc:
        return _err(500, f"Database error updating farm: {exc}")


@app.delete("/api/farms/{farm_id}")
def delete_farm(farm_id: str):
    """Delete a farm plot and its related records."""
    fid, _, err = _get_farm_or_err(farm_id, cols="id")
    if err:
        return err
    try:
        rowcount, _ = db.execute("DELETE FROM farms WHERE id = %s", (fid,))
        if rowcount == 0:
            return _err(404, "Farm not found.")
        return {"success": True, "message": "Farm and all its associated records deleted successfully."}
    except Exception as exc:
        return _err(500, f"Database error deleting farm: {exc}")


# --- Soil ---

def _cleanup_expired_reads():
    """Remove cached Soil Health Card reads older than 30 minutes."""
    cutoff = time.time() - READ_CACHE_TTL_SEC
    for rid in [k for k, v in soil_read_cache.items() if v["created_at"] < cutoff]:
        soil_read_cache.pop(rid, None)


def _envelope_check(vals_by_param, bounds):
    """Compare N, P, K, ph values against Model B valid_min..valid_max."""
    out = {}
    for param in ("N", "P", "K", "ph"):
        val, b = vals_by_param.get(param), bounds[param]
        is_out = val is not None and (float(val) < b["valid_min"] or float(val) > b["valid_max"])
        out[param] = {"out_of_range": is_out, "min": b["valid_min"], "max": b["valid_max"]}
    return out


def _soil_dict_from_row(row, include_meta=False):
    """Normalize a `farm_soil` DB row into standard soil JSON fields."""
    soil = {"N": _to_float_or_none(row["n_val"]), "P": _to_float_or_none(row["p_val"]), "K": _to_float_or_none(row["k_val"]), "ph": _to_float_or_none(row["ph_val"]), "oc": _to_float_or_none(row.get("oc_val")), "ec": _to_float_or_none(row.get("ec_val"))}
    if include_meta:
        soil.update({"farm_id": row["farm_id"], "soil_source": row.get("soil_source"), "saved_at": row.get("saved_at")})
    else:
        soil["source"] = row.get("soil_source") or "Soil Health Card"
    return soil


@app.post("/api/soil/upload")
def upload_soil_card(soil_card_file: UploadFile = File(default=None, alias="soil_card")):
    """Validate uploaded Soil Health Card, extract values via Gemini, and cache readId."""
    if soil_card_file is None:
        return _err(400, "No file was uploaded. Please upload a PDF, PNG, JPG, or JPEG file.", ok=False, rejected=True)
    ext = os.path.splitext(soil_card_file.filename or "")[1].lower()
    if ext not in ALLOWED_SOIL_EXTS:
        return _err(400, f"Unsupported file format '{ext}'. Accepts ONLY PDF, PNG, JPG, and JPEG files.", ok=False, rejected=True)
    file_bytes = soil_card_file.file.read()
    if len(file_bytes) > MAX_SOIL_BYTES:
        return _err(400, "File too large (max 10MB).", ok=False, rejected=True)

    mime_type = "image/jpeg" if soil_card_file.content_type == "image/jpg" else (soil_card_file.content_type or "")
    result = soil_card.read_soil_card(file_bytes, mime_type)
    if not result.get("ok"):
        reason = result.get("reason") or "Soil card was rejected by reader."
        return _err(422, reason, ok=False, rejected=True, reject_reason=reason)

    _cleanup_expired_reads()
    vals = result["values"]
    read_id = secrets.token_hex(16)
    soil_read_cache[read_id] = {"values": {"N": vals["n"], "P": vals["p"], "K": vals["k"], "ph": vals["ph"]}, "oc": vals.get("oc"), "ec": vals.get("ec"), "created_at": time.time()}
    lines = result.get("lines") or {}
    return {
        "success": True, "ok": True, "readId": read_id, "engine": result.get("engine", "gemini"),
        "values": {"N": vals["n"], "P": vals["p"], "K": vals["k"], "ph": vals["ph"], "oc": vals.get("oc"), "ec": vals.get("ec")},
        "N": vals["n"], "P": vals["p"], "K": vals["k"], "ph": vals["ph"], "oc": vals.get("oc"), "ec": vals.get("ec"),
        "matched_lines": {"N": lines.get("n", ""), "P": lines.get("p", ""), "K": lines.get("k", ""), "ph": lines.get("ph", ""), "oc": "", "ec": ""},
    }


@app.post("/api/farms/{farm_id}/soil")
def save_farm_soil(farm_id: str, payload: dict = Body(default_factory=dict)):
    """Validate and save N, P, K, pH (plus optional OC, EC) to `farm_soil`."""
    fid, _, err = _get_farm_or_err(farm_id, cols="id")
    if err:
        return err

    raw_req = {key: (payload.get(low) if low in payload else payload.get(high)) for key, low, high, _ in REQUIRED_SOIL}
    if any(v is None or v == "" for v in raw_req.values()):
        return _err(400, "Nitrogen (N), Phosphorus (P), Potassium (K), and pH are all required.")

    nums = {}
    for key, low, _, label in REQUIRED_SOIL:
        vmin, vmax = soil_card.SOIL_LIMITS[low]
        val = _to_float_or_none(raw_req[key])
        if val is None or val < vmin or val > vmax:
            return _err(400, f"{label} must be a number between {vmin} and {vmax}.")
        nums[key] = val

    for low, high, label in OPTIONAL_SOIL:
        vmin, vmax = soil_card.SOIL_LIMITS[low]
        raw = payload.get(low) if low in payload else payload.get(high)
        if raw is None or raw == "":
            nums[low] = None
        else:
            val = _to_float_or_none(raw)
            if val is None or val < vmin or val > vmax:
                return _err(400, f"{label} must be a number between {vmin} and {vmax}.")
            nums[low] = val

    read_id, soil_source = payload.get("readId"), "Entered by farmer"
    if read_id:
        _cleanup_expired_reads()
        entry = soil_read_cache.pop(read_id, None)
        if not entry:
            return _err(400, "Unknown or expired readId. Please re-read your soil card.")
        ev = entry["values"]
        unchanged = all(abs(nums[p] - float(ev[p])) < 0.001 for p in ("N", "P", "K", "ph"))
        soil_source = "Soil Health Card (read by AI)" if unchanged else "Card read, edited by farmer"
        for opt in ("oc", "ec"):
            if nums[opt] is None and entry.get(opt) is not None:
                nums[opt] = float(entry[opt])

    try:
        sql = "INSERT INTO farm_soil (farm_id, n_val, p_val, k_val, ph_val, oc_val, ec_val, soil_source, saved_at) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,NOW()) ON DUPLICATE KEY UPDATE n_val=VALUES(n_val), p_val=VALUES(p_val), k_val=VALUES(k_val), ph_val=VALUES(ph_val), oc_val=VALUES(oc_val), ec_val=VALUES(ec_val), soil_source=VALUES(soil_source), saved_at=NOW()"
        db.execute(sql, (fid, nums["N"], nums["P"], nums["K"], nums["ph"], nums["oc"], nums["ec"], soil_source))
        return {"success": True, "message": "Soil values successfully saved to this farm.", "soil": {"farm_id": fid, "N": nums["N"], "P": nums["P"], "K": nums["K"], "ph": nums["ph"], "oc": nums["oc"], "ec": nums["ec"], "soil_source": soil_source}}
    except Exception as exc:
        return _err(500, f"Database error saving farm soil: {exc}")


@app.get("/api/farms/{farm_id}/soil")
def get_farm_soil(farm_id: str):
    """Return saved soil values and Model B envelope bounds for one farm."""
    fid, _, err = _get_farm_or_err(farm_id, cols="id")
    if err:
        return err
    try:
        bounds = ml.metadata["model_b"]["bounds"]
        bounds_export = {p: {"min": bounds[p]["valid_min"], "max": bounds[p]["valid_max"]} for p in ("N", "P", "K", "ph")}
        row = db.query_one("SELECT * FROM farm_soil WHERE farm_id = %s", (fid,))
        if not row:
            return {"success": True, "saved": False, "soil": None, "envelope_bounds": bounds_export}
        soil = _soil_dict_from_row(row, include_meta=True)
        return {"success": True, "saved": True, "soil": soil, "envelope_check": _envelope_check(soil, bounds), "envelope_bounds": bounds_export}
    except Exception as exc:
        return _err(500, f"Database error retrieving farm soil: {exc}")


@app.delete("/api/farms/{farm_id}/soil")
def delete_farm_soil(farm_id: str):
    """Remove saved soil values for a farm."""
    fid, _, err = _get_farm_or_err(farm_id, cols="id")
    if err:
        return err
    try:
        db.execute("DELETE FROM farm_soil WHERE farm_id = %s", (fid,))
        return {"success": True, "message": "Saved soil values removed from this farm."}
    except Exception as exc:
        return _err(500, f"Database error deleting farm soil: {exc}")


# --- Advisory ---

def _format_pct(prob):
    """Format probability float as percentage display string."""
    num = _to_float_or_none(prob)
    if num is None:
        return "--%"
    return "<1%" if num < 1.0 else f"{num:.1f}%"


def _tier_message(confidence, in_range):
    """Map confidence % and range check to advisory tier wording."""
    if not in_range or confidence < 35.0:
        return "Unusual input - no confident recommendation"
    if confidence >= 75.0:
        return "Normal input - confident recommendation"
    return "Moderate confidence" if confidence >= 50.0 else "Low confidence"


def _tile_status(val, vmin, vmax):
    """Return Missing, In range, or Outside training range for an advisory tile."""
    if val is None:
        return "Missing"
    return "In range" if vmin <= val <= vmax else "Outside training range"


def _compute_farm_advisory(fid, farm):
    """Shared weather, soil, and Model A/B prediction builder used by Advisory and Income."""
    farm = _enrich_weather_coords(farm)
    weather = fetch_weather_data(farm["weather_lat"], farm["weather_lon"])
    bounds = ml.metadata["model_b"]["bounds"]
    envelope = {k: {"min": bounds[k].get("valid_min", 0), "max": bounds[k].get("valid_max", 1000), "unit": u} for k, u in FEATURE_UNITS.items()}
    saved_soil = db.query_one("SELECT * FROM farm_soil WHERE farm_id = %s", (fid,))

    model_used, model_code, soil_notice, soil_outside, soil_data = "Model A (Weather Only)", "model_a", None, False, None
    if saved_soil and all(saved_soil.get(c) is not None for c in ("n_val", "p_val", "k_val", "ph_val")):
        soil_data = _soil_dict_from_row(saved_soil, include_meta=False)
        if all(envelope[k]["min"] <= soil_data[k] <= envelope[k]["max"] for k in ("N", "P", "K", "ph")):
            model_used, model_code = "Model B (Full 7 Features)", "model_b"
        else:
            soil_outside = True
            soil_notice = "Your soil card values are outside the range this model was trained on, so this recommendation uses weather only."

    weather_inputs = {"temperature": weather["temperature"], "humidity": weather["humidity"], "rainfall": weather["rainfall"]}
    ml_input = {**weather_inputs, "N": soil_data["N"], "P": soil_data["P"], "K": soil_data["K"], "ph": soil_data["ph"]} if model_code == "model_b" else weather_inputs
    ml_result, _ = ml.predict(ml_input, use_soil=(model_code == "model_b"))
    active_soil = soil_data if model_code == "model_b" else None

    top_3 = [{"rank": idx, "crop": item["crop"], "probability": item["probability"], "probability_display": _format_pct(item["probability"]), "suitability": ml.make_suitability_text(item["crop"], weather, active_soil)} for idx, item in enumerate(ml_result.get("top_3") or [], start=1)]
    return {"farm": farm, "weather": weather, "weather_inputs": weather_inputs, "envelope": envelope, "soil_data": soil_data, "model_used": model_used, "model_code": model_code, "soil_outside": soil_outside, "soil_notice": soil_notice, "ml_result": ml_result, "top_3": top_3}


@app.get("/api/advisory/{farm_id}")
def get_advisory(farm_id: str):
    """Build crop advisory for a farm using live weather, saved soil, and Model A or Model B."""
    fid, farm, err = _get_farm_or_err(farm_id)
    if err:
        return err
    try:
        try:
            adv = _compute_farm_advisory(fid, farm)
        except WeatherError as w_err:
            return _err(503, w_err.message or "Live weather service unavailable", detail=w_err.detail or "Failed to retrieve live atmospheric weather for this farm location.")

        f, weather, soil_data, envelope, ml_res = adv["farm"], adv["weather"], adv["soil_data"], adv["envelope"], adv["ml_result"]
        src_low = (soil_data["source"] or "").lower() if soil_data else ""
        tile_soil_src = "Edited by farmer" if "edited" in src_low else ("Entered by farmer" if "entered" in src_low else ("Soil card (read by AI)" if "ai" in src_low else "Soil card"))

        tiles = []
        for key, label in (("N", "Nitrogen (N)"), ("P", "Phosphorus (P)"), ("K", "Potassium (K)"), ("ph", "Soil pH")):
            val, b = (soil_data[key] if soil_data else None), envelope[key]
            tiles.append({"name": key, "label": label, "value": val, "unit": b["unit"], "source": tile_soil_src if val is not None else None, "status": _tile_status(val, b["min"], b["max"]), "min": b["min"], "max": b["max"]})
        for key, label in (("temperature", "Temperature"), ("humidity", "Humidity"), ("rainfall", "Rainfall")):
            val, b = weather[key], envelope[key]
            tiles.append({"name": key, "label": label, "value": val, "unit": b["unit"], "source": f"Weather API ({weather['provider']})", "status": _tile_status(val, b["min"], b["max"]), "min": b["min"], "max": 100 if (key == "humidity" and b["max"] > 100) else b["max"]})

        conf_val, in_range = ml_res.get("confidence", 0), bool(ml_res.get("in_range"))
        return {
            "success": True,
            "farm": {"id": f["id"], "farm_name": f["farm_name"], "farmer_name": f.get("farmer_name"), "state": f["state"], "district": f["district"], "village": f["village"], "village_lat": f.get("village_lat"), "village_lon": f.get("village_lon"), "location_precision": f["location_precision"], "weather_lat": f["weather_lat"], "weather_lon": f["weather_lon"], "tenure": f.get("tenure"), "land_area": f.get("land_area")},
            "model_used": adv["model_used"], "model_code": adv["model_code"], "soil_outside_range": adv["soil_outside"], "soil_notice": adv["soil_notice"],
            "weather": {**adv["weather_inputs"], "rainfall_total_mm": weather["rainfall_total_mm"], "days_used": weather["days_used"], "provider": weather["provider"], "is_fallback": weather["is_fallback"], "window_start": weather["window_start"], "window_end": weather["window_end"], "latitude": f["weather_lat"], "longitude": f["weather_lon"], "location_precision": f["location_precision"]},
            "soil": soil_data, "tiles": tiles, "recommended_crop": ml_res["crop"], "confidence": conf_val, "confidence_display": _format_pct(conf_val),
            "tier_message": _tier_message(conf_val, in_range), "stability": ml_res.get("stability", 0), "in_range": in_range, "out_of_range_reasons": ml_res.get("out_of_range_reasons") or [], "top_3": adv["top_3"],
        }
    except Exception as exc:
        return _err(500, f"Internal server error processing advisory: {exc}")


# --- Income ---

def _fetch_mandi_records(state, api_key):
    """Fetch live Agmarknet records from data.gov.in for one state without disk caching."""
    if not api_key:
        return None, "Mandi price service unavailable (missing API key)"
    records, offset, limit = [], 0, 5000
    url = "https://api.data.gov.in/resource/9ef84268-d588-465a-a308-a864a43d0070"
    headers = {"Accept": "application/json", "User-Agent": "GROW2GAIN/2.0"}
    try:
        while offset < 10000:
            params = {"api-key": api_key, "format": "json", "limit": limit, "offset": offset, "filters[state]": state}
            res = httpx.get(url, params=params, headers=headers, timeout=20.0)
            res.raise_for_status()
            batch = res.json().get("records") or []
            records.extend(batch)
            if len(batch) < limit:
                break
            offset += len(batch)
        return records, None
    except Exception as exc:
        print(f"[Income Mandi Error] {type(exc).__name__}: data.gov.in fetch failed")
        return None, "Mandi price service unavailable"


def _find_crop_price(crop_name, farm_district, records, fetch_error):
    """Find latest modal mandi price (same district first, then state) for one crop."""
    commodities = CROP_MAP.get(crop_name.lower())
    if not commodities:
        return None, None, None, None, "Mandi price not available for this crop"
    if fetch_error is not None:
        return None, None, None, None, fetch_error

    dist_low = str(farm_district or "").strip().lower()
    district_hit, state_hit = None, None
    for r in records:
        if str(r.get("commodity") or "").strip() not in commodities:
            continue
        modal = _to_float_or_none(r.get("modal") if "modal" in r else r.get("modal_price"))
        if modal is None or modal <= 0:
            continue
        if str(r.get("district") or "").strip().lower() == dist_low:
            district_hit = (modal, r)
            break
        if state_hit is None:
            state_hit = (modal, r)

    chosen = district_hit or state_hit
    if not chosen:
        return None, None, None, None, "No mandi price reported today for your state"
    modal, rec = chosen
    return modal, rec.get("market") or None, rec.get("district") or None, rec.get("arrival_date") or None, None


@app.get("/api/income/{farm_id}")
def get_income(farm_id: str):
    """Return top-3 crops with live mandi prices and historical yields for one farm."""
    fid, farm, err = _get_farm_or_err(farm_id)
    if err:
        return err
    try:
        try:
            adv = _compute_farm_advisory(fid, farm)
        except WeatherError as w_err:
            return _err(503, w_err.message or "Live weather service unavailable", detail=w_err.detail or "Failed to retrieve live atmospheric weather for this farm location.")

        api_key = os.getenv("DATA_GOV_API_KEY", "").strip()
        records, mandi_err = _fetch_mandi_records(farm["state"], api_key)
        crops_out = []
        for item in adv["top_3"]:
            key = item["crop"].lower()
            price, market, m_dist, arrival_date, price_msg = _find_crop_price(item["crop"], farm.get("district"), records, mandi_err)
            y_val = CROP_YIELD.get(key)
            y_msg = None if y_val is not None else CROP_YIELD_REASONS.get(key, "Yield data not available.")
            crops_out.append({
                "rank": item["rank"], "crop": item["crop"], "probability_display": item["probability_display"],
                "price": price, "market": market, "district": m_dist, "arrival_date": arrival_date,
                "price_message": price_msg, "yield_qtl_per_acre": y_val, "yield_message": y_msg,
            })

        return {
            "success": True,
            "farm": {"id": farm["id"], "farm_name": farm["farm_name"], "land_area": farm.get("land_area"), "state": farm["state"], "district": farm["district"], "village": farm["village"]},
            "model_used": adv["model_used"],
            "yield_source": "ML estimate from third-party district data; government source not verified",
            "crops": crops_out,
        }
    except Exception as exc:
        return _err(500, f"Internal server error calculating income: {exc}")


# --- Static Frontend ---

if os.path.isdir(PUBLIC_DIR):
    @app.get("/")
    def serve_index():
        """Serve the single-page frontend entry file."""
        return FileResponse(os.path.join(PUBLIC_DIR, "index.html"))

    app.mount("/", StaticFiles(directory=PUBLIC_DIR, html=True), name="public_static")
