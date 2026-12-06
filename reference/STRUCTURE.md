# GROW2GAIN_ML_DB_REFERENCE

Evidence folder for the judges. The running app (`GROW2GAIN_SIMPLE`) never reads anything here.

| Path | Purpose |
|---|---|
| `ml/ml_training.py` | Whole ML pipeline in one file: load, 80/20 split, compare 8 algorithms, train Model A and B, evaluate, export joblib, check against the deployed models. Run `python ml_training.py` |
| `ml/data/Crop_recommendation.csv` | Training data (2,200 rows, 22 crops) |
| `ml/data/locations_seed.json`, `telangana_villages.json` | Seed data for the `locations` and `telangana_villages` tables |
| `ml/reports/` | Published evaluation, cross-validation and model-selection numbers |
| `yield_model/` | `yield.py` and the JSON it produced; the yields on the Income page come from `india_crop_yield.json` |
| `sql/db_schema_live.sql` | Real dump of the database schema |
| `db_setup/` | Two scripts that fill `locations` and `telangana_villages` |
| `docs/` | `judge_qa.md` and the presentation |

`yield.py` needs `data/crop_production.csv` to re-run, which was not in the zips. `ml_training.py` writes its joblib files to `ml/trained_output/`, so only 2 joblib files exist (in the app's `models/`).
