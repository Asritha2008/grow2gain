"""ML crop yield model. Run from the project folder:  python yield.py
Needs data/crop_production.csv (State_Name, District_Name, Crop_Year, Season, Crop, Area, Production).

The model (HistGradientBoostingRegressor) learns how far a year's yield moves away from the
recent 5-year yield of the same district, crop and season. It is tested on later years and
compared with simply using that recent yield. Predictions are saved for the website.
Farm production = predicted quintals per acre x farm acres (done by the website).
"""
import json
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor

SOURCE = Path("data/crop_production.csv")
OUTPUT = Path("data/india_crop_yield.json")
MODEL_FILE = Path("data/yield_model.joblib")
METRICS_FILE = Path("data/yield_metrics.json")
Q_PER_ACRE = 4.0468564          # tonnes/hectare -> quintals/acre
NOT_TONNES = ["Coconut", "Jute", "Mesta", "Jute & mesta", "Cotton(lint)", "Sannhamp"]
KEYS = ["State_Name", "District_Name", "Crop", "Season"]

NAMES = {"maize": "Maize", "chickpea": "Gram", "pigeonpeas": "Arhar/Tur",
         "mungbean": "Moong(Green Gram)", "blackgram": "Urad", "lentil": "Masoor",
         "mothbeans": "Moth", "banana": "Banana", "mango": "Mango", "grapes": "Grapes",
         "orange": "Orange", "papaya": "Papaya", "pomegranate": "Pome Granet"}
BLOCKED = {
    "rice": "Yield data and mandi price are for different forms (rice and paddy).",
    "cotton": "Yield data is cotton lint in bales; mandi price is for unginned cotton.",
    "coconut": "Yield data is counted in nuts, not quintals.",
    "jute": "Yield data is counted in bales, not quintals.",
}
ALL_CROPS = ["apple", "banana", "blackgram", "chickpea", "coconut", "coffee", "cotton",
             "grapes", "jute", "kidneybeans", "lentil", "maize", "mango", "mothbeans",
             "mungbean", "muskmelon", "orange", "papaya", "pigeonpeas", "pomegranate",
             "rice", "watermelon"]


def load():
    d = pd.read_csv(SOURCE)
    for c in KEYS:
        d[c] = d[c].str.strip()
    d = d.dropna(subset=["Area", "Production"])
    d = d[(d.Area > 0) & (d.Production > 0) & ~d.Crop.isin(NOT_TONNES)].copy()
    d["y"] = d.Production / d.Area * Q_PER_ACRE
    d = d[d.y <= d.groupby("Crop").y.transform(lambda s: s.quantile(0.995))]  # recording errors
    d["ly"] = np.log(d.y)
    return d.reset_index(drop=True)


def add_features(d):
    """History features use only EARLIER years, so there is no leakage."""
    for keys, name in ((KEYS, "district"),
                       (["State_Name", "Crop", "Season"], "state"),
                       (["Crop", "Season"], "country")):
        g = d.groupby(keys + ["Crop_Year"])["ly"].mean().reset_index()
        grouped = g.groupby(keys)["ly"]
        for n in (1, 3, 5, 10):
            g[f"{name}{n}"] = grouped.transform(
                lambda s: s.shift(1).rolling(n, min_periods=1).median())
        d = d.merge(g.drop(columns="ly"), on=keys + ["Crop_Year"], how="left")
    d["base"] = d.district5.fillna(d.state5).fillna(d.country5)
    history = [f"{n}{k}" for n in ("district", "state", "country") for k in (1, 3, 5, 10)]
    for h in history:
        d[h + "_diff"] = d[h] - d.base
    for c in KEYS:
        d[c + "_code"] = d[c].astype("category").cat.codes
    features = [h + "_diff" for h in history] + [c + "_code" for c in KEYS] + ["base", "Crop_Year"]
    return d, features


def train(rows, features, loss, quantile=None):
    extra = {"quantile": quantile} if quantile else {}
    model = HistGradientBoostingRegressor(loss=loss, max_iter=400, learning_rate=0.05,
                                          min_samples_leaf=50, random_state=42, **extra)
    return model.fit(rows[features].fillna(0), rows.ly - rows.base)


def predict(model, rows, features):
    return np.exp(rows.base + model.predict(rows[features].fillna(0)))


def choose_season(rows):
    counts = rows.Season.value_counts()
    if "Whole Year" in counts.index and counts["Whole Year"] >= counts.max() / 2:
        return "Whole Year"
    order = ["Kharif", "Rabi", "Summer", "Autumn", "Winter"]
    return max(counts.index, key=lambda s: (counts[s], -order.index(s) if s in order else -9))


def main():
    data = load()

    # ---- 1. Honest test: train on years before 2013, test on 2013-2015
    d, features = add_features(data)
    d = d.dropna(subset=["base"])
    train_rows, test = d[d.Crop_Year < 2013], d[d.Crop_Year >= 2013]
    models = {"low": train(train_rows, features, "quantile", 0.1),
              "typical": train(train_rows, features, "absolute_error"),
              "high": train(train_rows, features, "quantile", 0.9)}
    pred = {k: predict(m, test, features) for k, m in models.items()}
    baseline = np.exp(test.base)
    tel = (test.State_Name == "Telangana").values

    def score(p, mask):
        return {"mae": round(float(np.mean(np.abs(p[mask] - test.y[mask]))), 3),
                "median_error_percent": round(float(
                    np.median(np.abs(p[mask] - test.y[mask]) / test.y[mask]) * 100), 1)}

    everything = np.ones(len(test), dtype=bool)
    metrics = {"model": "HistGradientBoostingRegressor", "unit": "quintals per acre",
               "train_years": "1997-2012", "test_years": "2013-2015",
               "train_rows": int(len(train_rows)), "test_rows": int(len(test))}
    for label, mask in (("all_india", everything), ("telangana", tel)):
        metrics[label] = {"rows": int(mask.sum()), "model": score(pred["typical"], mask),
                          "baseline_recent_5_year": score(baseline, mask),
                          "share_inside_low_high_percent": round(float(np.mean(
                              (test.y[mask] >= pred["low"][mask]) &
                              (test.y[mask] <= pred["high"][mask])) * 100), 1)}
    print(json.dumps(metrics, indent=2))

    # ---- 2. Retrain on all years, then predict the year after the data ends
    models = {k: train(d, features, "quantile" if k != "typical" else "absolute_error",
                       {"low": 0.1, "high": 0.9}.get(k)) for k in models}
    next_year = int(data.Crop_Year.max()) + 1
    last = data.sort_values("Crop_Year").groupby(KEYS).tail(1).copy()
    area = data[data.Crop_Year >= next_year - 6].groupby(KEYS).Area.mean()
    last["Crop_Year"] = next_year
    last[["ly", "y", "Area", "Production"]] = np.nan
    full, features = add_features(pd.concat([data, last], ignore_index=True))
    future = full[(full.Crop_Year == next_year) & full.ly.isna()].dropna(subset=["base"]).copy()
    for k, m in models.items():
        future[k] = predict(m, future, features)
    future["low"] = future[["low", "typical"]].min(axis=1)
    future["high"] = future[["high", "typical"]].max(axis=1)
    future = future.set_index(KEYS)
    future["weight"] = area.reindex(future.index)
    future = future.reset_index()

    def entry(rows, history):
        years = sorted(int(y) for y in history.Crop_Year.unique())[-10:]
        out = {k: round(float(np.average(rows[k], weights=rows.weight)), 2)
               for k in ("low", "typical", "high")}
        out.update(season=rows.Season.iloc[0], years=years, year_count=len(years))
        return out

    def estimate(history, crop, main_season_only=False):
        """One season; only places with 5+ years of history and recent data."""
        if history.empty:
            return None, {}
        # All-India: use the season with the most records
        season = (history.Season.value_counts().index[0] if main_season_only
                  else choose_season(history))
        history = history[history.Season == season]
        rows = future[(future.Crop == crop) & (future.Season == season)].dropna(subset=["weight"])
        rows = rows.merge(history[["State_Name", "District_Name"]].drop_duplicates())
        counts = history.groupby("District_Name").Crop_Year.nunique()
        rows = rows[rows.District_Name.isin(counts[counts >= 5].index)]
        if rows.empty:
            return None, {}
        districts = {r: entry(rows[rows.District_Name == r], history[history.District_Name == r])
                     for r in sorted(rows.District_Name.unique())}
        return entry(rows, history), districts

    result = {"source": "ML predictions from district crop area and production data "
                        "(third-party GitHub copy; government source not verified)",
              "method": "ML model estimate", "unit": "quintals per acre",
              "district_note": "Districts and states are as named in the data (up to 2015).",
              "crops": {}}
    for crop in ALL_CROPS:
        if crop in BLOCKED:
            result["crops"][crop] = {"available": False, "reason": BLOCKED[crop]}
            continue
        states, all_india = {}, None
        if crop in NAMES:
            name = NAMES[crop]
            crop_rows = data[data.Crop == name]
            for state_name in sorted(crop_rows.State_Name.unique()):
                state, districts = estimate(crop_rows[crop_rows.State_Name == state_name], name)
                if state is not None:
                    states[state_name] = {"state": state, "districts": districts}
            all_india, _ = estimate(crop_rows, name, main_season_only=True)
        if not states and all_india is None:
            result["crops"][crop] = {"available": False,
                                     "reason": "Not enough yield data for the model."}
        else:
            result["crops"][crop] = {"available": True, "states": states,
                                     "all_india": all_india}

    for crop, c in result["crops"].items():
        if c["available"]:
            print(f"{crop:12} states={len(c['states']):3} "
                  f"districts={sum(len(v['districts']) for v in c['states'].values()):4} "
                  f"all_india={'yes' if c['all_india'] else 'no'}")
        else:
            print(f"{crop:12} NOT AVAILABLE {c['reason']}")

    OUTPUT.write_text(json.dumps(result, separators=(",", ":")), encoding="utf-8")
    METRICS_FILE.write_text(json.dumps(metrics, indent=2), encoding="utf-8")
    joblib.dump({"models": models, "features": features}, MODEL_FILE)
    print(f"\nSaved {OUTPUT}, {METRICS_FILE}, {MODEL_FILE}")


if __name__ == "__main__":
    main()
