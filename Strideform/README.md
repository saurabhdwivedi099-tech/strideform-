# Strideform

Estimate a player's average flying 30 m speed from their knee angle at first ground contact. Choose a different prediction target to estimate any of the other four recorded knee angles.

## Run the app

On Windows, double-click **Start Strideform.cmd**. Keep its window open while using the app. The launcher finds an installed Node.js runtime or the bundled Codex runtime and opens the app in your browser. Press Ctrl+C in the server window to stop it.

On a computer with Node.js 22.13 or newer, run `node local-server.mjs` from this folder and open the address it prints. No package installation is needed.

## Use your measurements

1. Enter an angle or move the slider. The estimate and chart update together. The points represent athletes, the line shows the fitted model, and the highlighted point shows your estimate.
2. Open **Dataset → Add observation** to add another athlete's first-contact angle and measured average flying 30 m speed. Use one independent observation per athlete. If you know the segment time in seconds, the corresponding speed in m/s is 30 divided by the time. The model uses the speed value you enter.
3. Open **Dataset → Add measurement** to define another numeric input and its unit. Select athlete IDs in the register to fill in the values for existing observations. You can also fill in the new field when adding athletes.
4. Expand **Additional measurements** on the predictor, select the new field, and enter a value. Use measurements that will be available when making the prediction. The server refits using athletes with all the selected measurements. With two inputs, it requires at least five complete observations and enough independent variation to validate the fit.

Local changes are saved in `storage/strideform.sqlite`. To back up everything, stop the server and copy that file. **Dataset → Export CSV** downloads the current measurements and units. A hosted installation keeps its own dataset.

## Original data and interpretation

The initial dataset contains 25 deidentified athlete rows from page 1 of Book (2).pdf. Athlete IDs, the five knee readings, flying 30 m time, and the recorded velocity are retained. The displayed mean is calculated from all five angles. The table labels the inputs “knee 1” through “knee5”. The app interprets “knee 1” as first contact and uses degrees. Confirm the measurement convention with the person who collected the data. Readings 2–5 retain their source labels.

On the original data, the fitted speed in m/s is `18.93485464 − 0.06372801 × angle in degrees`. The observed first-contact range is 143°–166°. At 152°, the estimated flying 30 m speed is 9.25 m/s. In-sample R² is 0.265. Holding out each athlete in turn gives a mean absolute error of 0.49 m/s, compared with 0.57 m/s for a prediction based on the other athletes' mean speed. These are estimates from a small sample. An independent group of athletes would be needed to measure accuracy on a new population.

## Extend the application

The browser interface lives in `ui/`. The server-side regression and validation live in `lib/model.mjs`, the HTTP API in `lib/api.mjs`, and the seed observations in `lib/seed.mjs`. The SQLite schema is in `drizzle/`. Measurement definitions and per-athlete values are stored separately so new numeric inputs can be added from the interface.

Run `node --test` for the model and API checks. Set `PORT` to change the local server port or `STRIDEFORM_DB` to select another SQLite file.
