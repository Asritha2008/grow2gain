"""
soil_card.py - Synchronous Gemini Vision reader for Indian Soil Health Cards.
Shared SOIL_LIMITS table is also imported by main.py so bounds are defined once.
"""

import base64
import json
import os
import httpx

ALLOWED_MIME_TYPES = {"application/pdf", "image/png", "image/jpeg"}

# Single source of truth for hard nutrient bounds across soil_card.py and main.py
SOIL_LIMITS = {
    "n": (0, 1000),
    "p": (0, 1000),
    "k": (0, 1000),
    "ph": (3, 10),
    "oc": (0, 5),
    "ec": (0, 10),
}

PROMPT = (
    'This is an Indian Soil Health Card. Read ONLY the "Test Value" column. '
    "Return JSON with exactly these keys: "
    '{"is_soil_card": true/false, '
    '"n": number or null, "n_unit": string or null, '
    '"p": number or null, "p_unit": string or null, '
    '"k": number or null, "k_unit": string or null, '
    '"ph": number or null, '
    '"oc": number or null, "ec": number or null, '
    '"lines": {"n": "the exact printed row for nitrogen", "p": "...", "k": "...", "ph": "..."}}. '
    "Available Nitrogen, Phosphorus and Potassium are the N, P, K values. "
    "If you cannot read a value clearly, use null. NEVER guess or invent a number."
)


def _reject(reason):
    """Return a consistent rejection dictionary."""
    return {"ok": False, "reason": reason}


def _is_number(value):
    """Return True if value is an int or float (and not a boolean)."""
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def read_soil_card(file_bytes, mime_type):
    """Send soil card bytes synchronously to Gemini Vision and validate extracted values."""
    if mime_type not in ALLOWED_MIME_TYPES:
        return _reject("Only PDF, PNG, JPG or JPEG files are allowed.")

    api_key = os.getenv("GEMINI_API_KEY", "")
    if not api_key:
        return _reject("GEMINI_API_KEY is missing in .env.")

    model = os.getenv("GEMINI_VISION_MODEL", "gemini-3.5-flash-lite")
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
    request_body = {
        "contents": [{"parts": [{"text": PROMPT}, {"inline_data": {"mime_type": mime_type, "data": base64.b64encode(file_bytes).decode("ascii")}}]}],
        "generationConfig": {"temperature": 0, "response_mime_type": "application/json"},
    }

    try:
        response = httpx.post(url, json=request_body, timeout=60.0)
        if response.status_code == 429:
            return _reject("Gemini daily or per-minute limit reached. Try again later.")
        if not response.is_success:
            try:
                detail = str(response.json().get("error", {}).get("message", ""))[:160]
            except Exception:
                detail = ""
            return _reject(f"Gemini error (HTTP {response.status_code}). {detail}".strip())
        data = json.loads(response.json()["candidates"][0]["content"]["parts"][0]["text"])
    except Exception as exc:
        return _reject(f"Could not read the card ({type(exc).__name__}). Try again.")

    if not data.get("is_soil_card"):
        return _reject("This does not look like a Soil Health Card.")

    for key in ("n", "p", "k"):
        if not _is_number(data.get(key)):
            return _reject(f"Could not read {key.upper()} clearly.")
        unit = str(data.get(f"{key}_unit") or "").lower().replace(" ", "")
        if unit != "kg/ha":
            return _reject(f"{key.upper()} unit is not kg/ha, so it was not used.")

    if not _is_number(data.get("ph")):
        return _reject("Could not read pH clearly.")

    for key in ("n", "p", "k", "ph"):
        low, high = SOIL_LIMITS[key]
        if data[key] < low or data[key] > high:
            return _reject(f"{key.upper()} = {data[key]} is outside the possible range.")

    values = {"n": data["n"], "p": data["p"], "k": data["k"], "ph": data["ph"]}
    for opt in ("oc", "ec"):
        raw = data.get(opt)
        low, high = SOIL_LIMITS[opt]
        values[opt] = raw if (_is_number(raw) and low <= raw <= high) else None

    return {"ok": True, "engine": "gemini", "values": values, "lines": data.get("lines") or {}}