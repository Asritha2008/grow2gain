"""
GROW2GAIN - complete ML training pipeline in ONE file.

Steps (each is a function, run in this order):
  1. load_data()        read Crop_recommendation.csv and check its SHA-256 fingerprint
  2. split_data()       80/20 stratified split, random_state=42 -> 1,760 train / 440 test
  3. compare_models()   8 candidate algorithms, 5-fold CV on the TRAIN rows only, then test score
  4. train_final()      Model A (weather only, RandomForest) and Model B (7 features, calibrated GaussianNB)
  5. evaluate()         test accuracy, macro F1, per-crop report, confusion matrices
  6. save_bundles()     write the two .joblib bundles + evaluation_report.json to trained_output/
  7. verify_deployed()  load the app's models/ files and confirm they predict identically

Run:   python ml_training.py            (full run, about 1-2 minutes)
       python ml_training.py --quick    (skip the 8-model comparison)

Nothing in the app's models/ folder is overwritten. New files go to ml/trained_output/.
"""
import argparse, hashlib, json, os, sys, warnings
from datetime import datetime, timezone

import joblib
import numpy as np
import pandas as pd
from sklearn.calibration import CalibratedClassifierCV
from sklearn.ensemble import (ExtraTreesClassifier, HistGradientBoostingClassifier,
                              IsolationForest, RandomForestClassifier)
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, classification_report, confusion_matrix, f1_score
from sklearn.model_selection import StratifiedKFold, cross_val_score, train_test_split
from sklearn.naive_bayes import GaussianNB
from sklearn.neighbors import KNeighborsClassifier
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.svm import SVC
from sklearn.tree import DecisionTreeClassifier

warnings.filterwarnings("ignore")

HERE = os.path.dirname(os.path.abspath(__file__))
DATA_CSV = os.path.join(HERE, "data", "Crop_recommendation.csv")
OUT_DIR = os.path.join(HERE, "trained_output")
APP_MODELS = os.path.normpath(os.path.join(HERE, "..", "..", "GROW2GAIN_SIMPLE", "models"))

# Dataset fingerprint recorded inside the deployed models (proves the same data was used)
EXPECTED_SHA256 = "808e1d84a544647f1ab2fdae04f434b1842692d6be09eee18a5c2d43eb78d77c"

SEED = 42
FEATURES_A = ["temperature", "humidity", "rainfall"]                      # Model A: weather only
FEATURES_B = ["N", "P", "K", "temperature", "humidity", "ph", "rainfall"]  # Model B: weather + soil
TARGET = "label"

# Confidence thresholds stored inside Model B's bundle (read by ml.py / main.py)
THRESHOLDS_B = {"prob_threshold_95": 0.2, "gap_threshold_95": 0.05,
                "high_conf_prob": 0.7, "high_conf_gap": 0.3,
                "med_conf_prob": 0.4, "med_conf_gap": 0.1}


def load_data():
    with open(DATA_CSV, "rb") as f:
        sha = hashlib.sha256(f.read()).hexdigest()
    df = pd.read_csv(DATA_CSV)
    print(f"[1] Loaded {len(df)} rows, {df[TARGET].nunique()} crops. SHA-256 match: {sha == EXPECTED_SHA256}")
    return df, sha


def split_data(df):
    train, test = train_test_split(df, test_size=0.20, random_state=SEED, stratify=df[TARGET])
    print(f"[2] Split 80/20 stratified (seed {SEED}): {len(train)} train / {len(test)} test")
    return train, test


def candidates():
    """Eight algorithms compared. Scaling is used only where the algorithm needs it."""
    scaled = lambda clf: Pipeline([("scaler", StandardScaler()), ("clf", clf)])
    return {
        "RandomForest": RandomForestClassifier(n_estimators=100, random_state=SEED),
        "ExtraTrees": ExtraTreesClassifier(n_estimators=100, random_state=SEED),
        "HistGradientBoosting": HistGradientBoostingClassifier(random_state=SEED),
        "DecisionTree": DecisionTreeClassifier(random_state=SEED),
        "GaussianNB": GaussianNB(),
        "LogisticRegression": scaled(LogisticRegression(max_iter=1000, random_state=SEED)),
        "SVC": scaled(SVC(probability=True, random_state=SEED)),
        "KNeighbors": scaled(KNeighborsClassifier()),
    }


def compare_models(train, test):
    """CV uses ONLY the training rows, so the test rows stay untouched for the final score."""
    cv = StratifiedKFold(n_splits=5, shuffle=True, random_state=SEED)
    results = {}
    for tag, feats in (("model_a_weather", FEATURES_A), ("model_b_full", FEATURES_B)):
        print(f"[3] Comparing 8 algorithms for {tag} ({len(feats)} features)")
        rows = []
        for name, clf in candidates().items():
            cv_scores = cross_val_score(clf, train[feats], train[TARGET], cv=cv, scoring="accuracy")
            clf.fit(train[feats], train[TARGET])
            test_acc = accuracy_score(test[TARGET], clf.predict(test[feats]))
            rows.append({"algorithm": name, "cv_accuracy_mean": round(cv_scores.mean(), 4),
                         "cv_accuracy_std": round(cv_scores.std(), 4), "test_accuracy": round(test_acc, 4)})
            print(f"      {name:22s} CV {cv_scores.mean():.4f} +/- {cv_scores.std():.4f}   test {test_acc:.4f}")
        results[tag] = sorted(rows, key=lambda r: -r["cv_accuracy_mean"])
    return results


def train_final(train):
    """Model A: RandomForest on weather only.  Model B: isotonic-calibrated GaussianNB on all 7 features.
    Each model also gets an IsolationForest (3% contamination) used to flag out-of-range inputs."""
    model_a = RandomForestClassifier(n_jobs=-1, random_state=SEED).fit(train[FEATURES_A], train[TARGET])
    model_b = CalibratedClassifierCV(GaussianNB(), cv=5, method="isotonic").fit(train[FEATURES_B], train[TARGET])
    ood_a = IsolationForest(contamination=0.03, random_state=SEED).fit(train[FEATURES_A])
    ood_b = IsolationForest(contamination=0.03, random_state=SEED).fit(train[FEATURES_B])
    print("[4] Trained Model A (RandomForest, weather) and Model B (calibrated GaussianNB, 7 features)")
    return model_a, model_b, ood_a, ood_b


def evaluate(model_a, model_b, train, test):
    report = {}
    for tag, model, feats in (("model_a", model_a, FEATURES_A), ("model_b", model_b, FEATURES_B)):
        pred = model.predict(test[feats])
        report[tag] = {
            "features": feats,
            "n_train": len(train), "n_test": len(test),
            "train_accuracy": float(accuracy_score(train[TARGET], model.predict(train[feats]))),
            "test_accuracy": float(accuracy_score(test[TARGET], pred)),
            "test_macro_f1": float(f1_score(test[TARGET], pred, average="macro")),
            "per_crop": classification_report(test[TARGET], pred, output_dict=True, zero_division=0),
            "confusion_matrix": confusion_matrix(test[TARGET], pred, labels=list(model.classes_)).tolist(),
            "classes": list(model.classes_),
        }
        print(f"[5] {tag}: test accuracy {report[tag]['test_accuracy']:.4f}, macro F1 {report[tag]['test_macro_f1']:.4f}")
    return report


def feature_stats(df, feats):
    """min/max/mean/std over the FULL dataset; used to range-check farm inputs at prediction time."""
    bounds = {c: {"min": float(df[c].min()), "max": float(df[c].max()),
                  "mean": round(float(df[c].mean()), 2), "std": round(float(df[c].std()), 2)} for c in feats}
    ranges = {c: float(df[c].max() - df[c].min()) for c in feats}
    return bounds, ranges


def save_bundles(df, sha, model_a, model_b, ood_a, ood_b, report, comparison):
    os.makedirs(OUT_DIR, exist_ok=True)
    now = datetime.now(timezone.utc).isoformat()
    bundles = {
        "crop_recommender_weather_only.joblib": (model_a, ood_a, FEATURES_A, "RandomForest_WeatherOnly", None),
        "crop_recommender.joblib": (model_b, ood_b, FEATURES_B, "GaussianNB", THRESHOLDS_B),
    }
    for fname, (model, ood, feats, name, thr) in bundles.items():
        bounds, ranges = feature_stats(df, feats)
        meta = {"model_name": name, "date": now, "dataset_sha256": sha}
        if thr:
            meta["calibration"] = "isotonic"
        bundle = {"model": model, "classes": list(model.classes_), "features": feats,
                  "ood_detector": ood, "feature_bounds": bounds, "feature_ranges": ranges, "metadata": meta}
        if thr:
            bundle["thresholds"] = thr
        joblib.dump(bundle, os.path.join(OUT_DIR, fname))
    with open(os.path.join(OUT_DIR, "evaluation_report.json"), "w", encoding="utf-8") as f:
        json.dump({"generated_at": now, "dataset_sha256": sha, "split": "80/20 stratified, seed 42",
                   "evaluation": report, "algorithm_comparison": comparison}, f, indent=2)
    print(f"[6] Saved 2 joblib bundles + evaluation_report.json to {OUT_DIR}")


def verify_deployed(test):
    """Confirm the files the app actually loads behave exactly like the freshly trained ones."""
    print("[7] Checking the deployed models in the app folder")
    if not os.path.isdir(APP_MODELS):
        print(f"    App models folder not found at {APP_MODELS}. Skipped.")
        return
    for fname, feats in (("crop_recommender_weather_only.joblib", FEATURES_A), ("crop_recommender.joblib", FEATURES_B)):
        new = joblib.load(os.path.join(OUT_DIR, fname))
        old = joblib.load(os.path.join(APP_MODELS, fname))
        same = bool((new["model"].predict(test[feats]) == old["model"].predict(test[feats])).all())
        acc = accuracy_score(test[TARGET], old["model"].predict(test[feats]))
        print(f"    {fname}: deployed test accuracy {acc:.4f}, predictions identical to retrained: {same}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--quick", action="store_true", help="skip the 8-algorithm comparison")
    args = ap.parse_args()
    df, sha = load_data()
    if sha != EXPECTED_SHA256:
        sys.exit("Dataset differs from the one the deployed models were trained on.")
    train, test = split_data(df)
    comparison = {} if args.quick else compare_models(train, test)
    model_a, model_b, ood_a, ood_b = train_final(train)
    report = evaluate(model_a, model_b, train, test)
    save_bundles(df, sha, model_a, model_b, ood_a, ood_b, report, comparison)
    verify_deployed(test)


if __name__ == "__main__":
    main()
