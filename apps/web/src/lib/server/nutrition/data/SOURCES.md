# Shipped nutrition tables

Each file here is made by the repository's converter from a pinned source
file. Do not edit a file by hand: run the converter again and update this record.
See `docs/architecture.md` "Nutrition estimates" for the nutrient definition and
for why INSA and CIQUAL are not shipped.

## usda-sr.json

| | |
| --- | --- |
| Source | USDA FoodData Central, SR Legacy (April 2018, final release) |
| Source file | `FoodData_Central_sr_legacy_food_csv_2018-04.zip` |
| Download URL | https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_sr_legacy_food_csv_2018-04.zip |
| Source sha256 | `b80817294b8850530aaedf2e515c02593b1824f763a0ff356e5c2081643e6fd0` |
| Downloaded | 2026-11-29 |
| Licence | Public domain (CC0 1.0, per data.gov). See `THIRD_PARTY_NOTICES`. |
| Command | `npm run nutrition:convert -- usda-sr <folder of the unzipped CSV files> --out apps/web/src/lib/server/nutrition/data/usda-sr.json` |
| Output sha256 | `118c0483c05a7fa3f521e02b5d07bb775388d8dfb26652d11f074767eed0b930` |
| Output | 7,793 foods, 1,689,946 bytes |

The converter reads `food.csv`, `food_category.csv` and `food_nutrient.csv`.
It gives the same output from the `.zip` itself.
