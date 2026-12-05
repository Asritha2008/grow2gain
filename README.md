# GROW2GAIN (Simplified Backend)

Simplified FastAPI + MySQL backend for crop recommendation (Model A & Model B), Soil Health Card reading (Gemini Vision), and 365-day weather profiles.

## Structure
- `main.py` — Unified FastAPI app (health, locations, weather, farms, soil, advisory)
- `db.py` — `.env` loader & PyMySQL query helpers
- `ml.py` — Direct scikit-learn Model A / Model B loader, range checks, stability, and suitability text
- `soil_card.py` — Synchronous Gemini Vision Soil Health Card parser & validator
- `models/` — `crop_recommender.joblib`, `crop_recommender_weather_only.joblib`, `model_metadata.json`, `crop_profiles.json`
- `start_backend.ps1` — Launches `uvicorn main:app` on port `3000` using `venv\`

## Run
```powershell
.\start_backend.ps1
```
*(API docs routes `/docs`, `/redoc`, `/openapi.json` are disabled.)*
