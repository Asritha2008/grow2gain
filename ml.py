"""
ml.py - Loads Model A (weather) and Model B (soil + weather) and runs crop predictions.
"""

import json
import os
import joblib
import numpy as np
import pandas as pd

MODELS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "models")
models_loaded = False
model_a = None
model_b = None
features_a = ["temperature", "humidity", "rainfall"]
features_b = ["N", "P", "K", "temperature", "humidity", "ph", "rainfall"]
classes_a = []
classes_b = []
metadata = None
crop_profiles = {}

WEATHER_TEXT = (
    ("temperature", "temperature", "lower than typical", "higher than typical", "°C", "temperature", "°C"),
    ("humidity", "humidity", "drier than typical", "more humid than typical", "%", "humidity", "%"),
    ("rainfall", "monthly rainfall", "lower than typical", "higher than typical", " mm", "rainfall", " mm/month"),
)


def _unpack_bundle(path, default_features):
    """Load one joblib bundle and return (model, features, classes)."""
    bundle = joblib.load(path)
    if isinstance(bundle, dict) and "model" in bundle:
        model = bundle["model"]
        return model, bundle.get("features", default_features), list(bundle.get("classes", getattr(model, "classes_", [])))
    return bundle, default_features, list(getattr(bundle, "classes_", []))


def load_models():
    """Load both models, metadata bounds, and crop profiles once into memory."""
    global models_loaded, model_a, model_b, features_a, features_b, classes_a, classes_b, metadata, crop_profiles
    if models_loaded:
        return
    model_a, features_a, classes_a = _unpack_bundle(os.path.join(MODELS_DIR, "crop_recommender_weather_only.joblib"), features_a)
    model_b, features_b, classes_b = _unpack_bundle(os.path.join(MODELS_DIR, "crop_recommender.joblib"), features_b)
    with open(os.path.join(MODELS_DIR, "model_metadata.json"), "r", encoding="utf-8") as f:
        metadata = json.load(f)
    profiles_path = os.path.join(MODELS_DIR, "crop_profiles.json")
    if os.path.exists(profiles_path):
        with open(profiles_path, "r", encoding="utf-8") as f:
            crop_profiles = json.load(f)
    models_loaded = True
    print(f"[ML] Loaded Model A ({model_a.__class__.__name__}) and Model B ({model_b.__class__.__name__})")


def check_out_of_range(input_dict, feature_bounds):
    """Check every feature against valid_min..valid_max and return (in_range, reasons)."""
    reasons = []
    for feature, value in input_dict.items():
        if feature in feature_bounds:
            b = feature_bounds[feature]
            if value < b["valid_min"] or value > b["valid_max"]:
                reasons.append(f"{feature} ({value}) is out of acceptable training range [{b['valid_min']}, {b['valid_max']}]")
    return len(reasons) == 0, reasons


def get_stability(model, feature_values, feature_cols, n_trials=30):
    """Perturb inputs by +/-10% across 30 trials (seed 42) and return % matching predictions."""
    base_array = np.array(feature_values, dtype=float).reshape(1, -1)
    base_pred = model.predict(pd.DataFrame(base_array, columns=feature_cols))[0]
    rng = np.random.RandomState(42)
    matches = 0
    for _ in range(n_trials):
        noise = rng.uniform(-0.10, 0.10, size=base_array.shape)
        perturbed = np.clip(base_array * (1.0 + noise), a_min=0.0, a_max=None)
        if model.predict(pd.DataFrame(perturbed, columns=feature_cols))[0] == base_pred:
            matches += 1
    return round((matches / n_trials) * 100, 1)


def predict(input_data, use_soil=False):
    """Run Model A (use_soil=False) or Model B (use_soil=True) with range and confidence checks."""
    load_models()
    model, feature_cols, fallback_classes, bounds_key = (
        (model_b, features_b, classes_b, "model_b") if use_soil else (model_a, features_a, classes_a, "model_a")
    )
    missing = [f for f in feature_cols if f not in input_data or input_data[f] is None or input_data[f] == ""]
    if missing:
        return {"error": f"Missing required features: {', '.join(missing)}"}, 400

    clean_input = {}
    try:
        for feature in feature_cols:
            clean_input[feature] = float(input_data[feature])
    except (ValueError, TypeError) as exc:
        return {"error": f"Invalid numeric value in features: {exc}"}, 400

    range_ok, range_reasons = check_out_of_range(clean_input, metadata[bounds_key]["bounds"])
    classes = list(getattr(model, "classes_", fallback_classes))
    probs = model.predict_proba(pd.DataFrame([clean_input], columns=feature_cols))[0]
    sorted_idx = np.argsort(probs)[::-1]

    top_idx = sorted_idx[0]
    top_crop = str(classes[top_idx])
    top_conf = round(float(probs[top_idx]) * 100, 2)
    top_3 = [{"crop": str(classes[i]), "probability": round(float(probs[i]) * 100, 2)} for i in sorted_idx[:3]]

    confidence_ok = top_conf >= 35.0
    if not confidence_ok:
        range_reasons.append(f"Prediction confidence ({top_conf}%) is below the 35% reliability threshold.")

    in_range = bool(range_ok and confidence_ok)
    stability = get_stability(model, [clean_input[f] for f in feature_cols], feature_cols)
    if in_range:
        recommended = top_crop
        tier = "confident" if top_conf >= 75.0 else ("moderate confidence" if top_conf >= 50.0 else "low confidence")
        msg = f"Normal input - {tier} recommendation"
    else:
        recommended = "Unusual input - no confident recommendation"
        msg = "; ".join(range_reasons) if range_reasons else "Input deviates significantly from agricultural patterns."

    return {
        "crop": recommended, "predicted_class": top_crop, "confidence": top_conf, "in_range": in_range,
        "out_of_range_reasons": range_reasons, "stability": stability, "top_3": top_3,
        "features_used": clean_input, "status_message": msg,
    }, 200


def make_suitability_text(crop_name, weather, soil=None):
    """Explain how farm weather and soil compare to the crop's 5th-95th percentile profile."""
    load_models()
    profile = crop_profiles.get(crop_name.lower())
    if not profile or not profile.get("ranges"):
        return f"Agro-climatic suitability: Typical weather conditions for {crop_name}."

    ranges, outside, inside = profile["ranges"], [], []
    for key, out_label, low_txt, high_txt, out_unit, in_label, in_unit in WEATHER_TEXT:
        if key in ranges:
            val, r = weather[key], ranges[key]
            if val < r["p5"]:
                outside.append(f"{out_label} is {low_txt} ({val}{out_unit} vs {r['p5']}-{r['p95']}{out_unit})")
            elif val > r["p95"]:
                outside.append(f"{out_label} is {high_txt} ({val}{out_unit} vs {r['p5']}-{r['p95']}{out_unit})")
            else:
                inside.append(f"{in_label} ({val}{in_unit})")

    if soil:
        for key, label in (("N", "soil N"), ("P", "soil P"), ("K", "soil K"), ("ph", "soil pH")):
            val = soil.get(key)
            if val is not None and key in ranges:
                r, unit = ranges[key], (" kg/ha" if key != "ph" else "")
                if val < r["p5"] or val > r["p95"]:
                    outside.append(f"{label} ({val}{unit}) outside typical range ({r['p5']}-{r['p95']})")
                else:
                    inside.append(f"{label} ({val}{unit})")

    prefix = "Soil and weather values" if soil else "Weather values"
    if not outside:
        return f"Optimal match: {prefix} for {', '.join(inside)} all fall within the typical 5th-95th percentile growing range for {crop_name}."
    tail = f" {', '.join(inside)} within typical range." if inside else ""
    return f"Partial match: {'; '.join(outside)}.{tail}"
