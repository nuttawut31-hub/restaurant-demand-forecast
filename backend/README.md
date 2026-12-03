# Restaurant prep forecast API

A portfolio prototype. Its default dataset is synthetic and does not show real restaurant performance.

## Run locally

Create and activate a Python 3.11+ environment, install requirements.txt, then run from the backend folder:

    uvicorn app.main:app --reload

The API is at http://127.0.0.1:8000 and interactive docs are at /docs.

## CSV format

Required: date, menu_item, units_sold.

Optional: units_prepared, units_wasted, unit_cost, promotion. Use ISO dates (YYYY-MM-DD). Missing date/menu combinations are treated as zero sales. Duplicate date/menu rows are combined.

Uploaded data is stored in backend/data/restaurant.sqlite and remains active after restart. Use POST /api/data/restore-sample to restore the sample dataset.

Download the example CSV at GET /api/data/sample.csv.
