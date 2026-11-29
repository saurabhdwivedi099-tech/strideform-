/** Ordinary least squares, with one independent athlete per row. */
export class ModelError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ModelError";
    this.code = code;
  }
}

const subsequentReadings = ["knee2", "knee3", "knee4", "knee5"];
const sum = values => values.reduce((total, value) => total + value, 0);
const mean = values => sum(values) / values.length;
const dot = (a, b) => sum(a.map((value, i) => value * b[i]));
const validKey = key => typeof key === "string" && /^[a-z][a-z\d_]*$/i.test(key)
  && !["__proto__", "prototype", "constructor"].includes(key);

function measurement(row, key) {
  if (key === "meanKnee2to5") {
    const values = subsequentReadings.map(field => row[field]);
    return values.every(Number.isFinite) ? mean(values) : undefined;
  }
  return Object.hasOwn(row, key) ? row[key] : undefined;
}

/** Center and normalize the columns before a QR factorization. The resulting
 * orthonormal columns also give the leverages needed for exact leave-one-out errors. */
function decompose(columns, features) {
  const q = [];
  const means = columns.map(mean);
  const scales = [];
  const r = columns.map(() => Array(columns.length).fill(0));
  for (const [j, column] of columns.entries()) {
    if (column.every(value => value === column[0])) {
      throw new ModelError("constant_feature", `Every complete observation has the same value for ${features[j]}. Add observations with different values or remove this input.`);
    }
    const centered = column.map(value => value - means[j]);
    const scale = Math.sqrt(dot(centered, centered));
    scales.push(scale);
    const remaining = centered.map(value => value / scale);
    for (let k = 0; k < j; k++) {
      r[k][j] = dot(q[k], remaining);
      for (let i = 0; i < remaining.length; i++) remaining[i] -= r[k][j] * q[k][i];
    }
    r[j][j] = Math.sqrt(dot(remaining, remaining));
    if (!(r[j][j] > 1e-8)) {
      throw new ModelError("dependent_features", "These inputs share too much information to estimate separate effects. Remove a redundant input or collect more varied observations.");
    }
    q.push(remaining.map(value => value / r[j][j]));
  }
  return { q, r, means, scales };
}

export function fitModel(rows, features = ["knee1"], target = "speed") {
  if (!Array.isArray(rows) || !Array.isArray(features) || !features.length
    || !validKey(target) || !features.every(validKey) || new Set(features).size !== features.length) {
    throw new ModelError("invalid_model", "Select a target and at least one distinct numeric input.");
  }
  if (features.includes(target) || (target === "meanKnee2to5" && features.some(key => subsequentReadings.includes(key)))) {
    throw new ModelError("target_as_feature", "Choose inputs separate from the outcome being predicted.");
  }

  const records = [];
  const ids = new Set();
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const inputs = features.map(key => measurement(row, key));
    const outcome = measurement(row, target);
    if (!inputs.every(Number.isFinite) || !Number.isFinite(outcome)) continue;
    if (typeof row.id !== "string" || !row.id.trim() || ids.has(row.id)) {
      throw new ModelError("athlete_id", "Give each independent athlete one unique record ID for leave-one-athlete-out validation.");
    }
    ids.add(row.id);
    records.push({ id: row.id, inputs, outcome });
  }
  const n = records.length;
  const p = features.length;
  const minimum = p + 3;
  if (n < minimum) {
    throw new ModelError("insufficient_data", `This model needs at least ${minimum} athletes with all selected inputs and the recorded outcome. Currently ${n} qualify.`);
  }
  const columns = features.map((_, j) => records.map(record => record.inputs[j]));
  const ranges = Object.fromEntries(features.map((key, j) => [key, columns[j].reduce(
    (bounds, value) => ({ min: Math.min(bounds.min, value), max: Math.max(bounds.max, value) }),
    { min: Infinity, max: -Infinity }
  )]));
  const { q, r, means, scales } = decompose(columns, features);
  const outcomes = records.map(record => record.outcome);
  const outcomeMean = mean(outcomes);
  const centeredY = outcomes.map(value => value - outcomeMean);
  const slopes = q.map(column => dot(column, centeredY));
  // Solve R b = Q' y in standardized coordinates by back substitution.
  for (let j = p - 1; j >= 0; j--) {
    for (let k = j + 1; k < p; k++) slopes[j] -= r[j][k] * slopes[k];
    slopes[j] /= r[j][j];
  }
  const weights = slopes.map((value, j) => value / scales[j]);
  const coefficients = Object.fromEntries(features.map((key, j) => [key, weights[j]]));
  const intercept = outcomeMean - dot(weights, means);
  let maxLeverage = 0;
  let looAbsoluteError = 0;
  let squaredError = 0;
  const points = records.map(({ id, inputs, outcome }, i) => {
    const fitted = outcomeMean + sum(weights.map((weight, j) => weight * (inputs[j] - means[j])));
    const residual = outcome - fitted;
    const leverage = 1 / n + sum(q.map(column => column[i] ** 2));
    if (1 - leverage <= 1e-8) {
      throw new ModelError("unstable_validation", "Leaving one athlete out makes the fit underdetermined. Add observations with different combinations of these input values.");
    }
    maxLeverage = Math.max(maxLeverage, leverage);
    looAbsoluteError += Math.abs(residual / (1 - leverage));
    squaredError += residual ** 2;
    return { id, x: inputs[0], y: outcome, fitted };
  });
  const totalVariation = dot(centeredY, centeredY);
  return {
    features: [...features], target, n, excluded: rows.length - n, ranges,
    coefficients, intercept,
    r2: outcomes.every(value => value === outcomes[0]) ? null : 1 - squaredError / totalVariation,
    mae: looAbsoluteError / n,
    baselineMae: sum(centeredY.map(Math.abs)) / (n - 1),
    points,
    line: p === 1 ? [ranges[features[0]].min, ranges[features[0]].max].map(x => ({
      x, y: outcomeMean + weights[0] * (x - means[0])
    })) : [],
    support: { means, scales, r, maxLeverage, outcomeMean }
  };
}

/** Check each input against the training range. With multiple inputs also reject
 * combinations farther from the fitted data center than any training athlete. */
export function predictModel(model, inputs) {
  const { features, support } = model;
  const values = features.map((key, j) => {
    const value = inputs && Object.hasOwn(inputs, key) ? inputs[key] : undefined;
    if (!Number.isFinite(value)) throw new ModelError("invalid_input", `Enter a finite number for ${key}.`);
    const { min, max } = model.ranges[key];
    if (value < min || value > max) {
      throw new ModelError("outside_range", `Enter ${key} between ${min} and ${max}, the observed range.`);
    }
    return value - support.means[j];
  });
  if (features.length > 1) {
    const coordinates = values.map((value, j) => value / support.scales[j]);
    // Solve R' u = x for the proposed row, so its leverage is 1/n + u' u.
    for (let j = 0; j < coordinates.length; j++) {
      for (let k = 0; k < j; k++) coordinates[j] -= support.r[k][j] * coordinates[k];
      coordinates[j] /= support.r[j][j];
    }
    const leverage = 1 / model.n + dot(coordinates, coordinates);
    if (leverage > support.maxLeverage + 1e-8) {
      throw new ModelError("unsupported_combination", "This combination is farther from the data center than any training athlete. Try values closer to the observed combinations.");
    }
  }
  return support.outcomeMean + sum(values.map((value, j) => value * model.coefficients[features[j]]));
}
