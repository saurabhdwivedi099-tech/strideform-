import assert from "node:assert/strict";
import test from "node:test";
import { fitModel, predictModel } from "../lib/model.mjs";

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} vs ${expected}`);
const failsWith = code => error => error.name === "ModelError" && error.code === code;
const rows = [11, 8, 10, 9, 8, 8, 7, 5].map((speed, i) => ({
  id: `A${i + 1}`, knee1: i + 140, speed
}));

test("analytic leave-one-athlete-out error equals explicit independent refits", () => {
  const model = fitModel(rows);
  let error = 0;
  let baseline = 0;
  for (const held of rows) {
    const train = rows.filter(row => row !== held);
    const loo = fitModel(train);
    // Holdouts at the sample endpoints test validation independent of the UI's extrapolation guard.
    error += Math.abs(held.speed - (loo.intercept + loo.coefficients.knee1 * held.knee1));
    baseline += Math.abs(held.speed - train.reduce((sum, row) => sum + row.speed, 0) / train.length);
  }
  close(model.mae, error / rows.length);
  close(model.baselineMae, baseline / rows.length);
  assert.deepEqual(model.ranges.knee1, { min: 140, max: 147 });
  assert.deepEqual(model.line.map(point => point.x), [140, 147]);
  close(predictModel(model, { knee1: 147 }), model.line[1].y);
  assert.throws(() => predictModel(model, { knee1: 147.01 }), failsWith("outside_range"));
  assert.throws(() => predictModel(model, { knee1: "" }), failsWith("invalid_input"));
});

test("flexible inputs fit complete records and reject unsupported combinations", () => {
  const withHip = rows.map((row, i) => {
    const hip = 85 + i + (i % 2) * 0.75;
    return { ...row, hip, speed: 1.35 * row.knee1 - 0.4 * hip + 2 };
  });
  const allRows = [...withHip, { id: "A9", knee1: 200, speed: 10, hip: null }];
  const model = fitModel(allRows, ["knee1", "hip"]);
  assert.equal(model.n, 8);
  assert.equal(model.excluded, 1);
  assert.deepEqual(model.line, []);
  close(model.coefficients.knee1, 1.35);
  close(model.coefficients.hip, -0.4);
  close(model.intercept, 2);
  close(model.r2, 1);
  close(model.mae, 0);
  for (const row of withHip) close(predictModel(model, row), row.speed);
  assert.throws(() => predictModel(model, { knee1: 140, hip: 92 }), failsWith("unsupported_combination"));
});

test("optional knee targets derive the mean from readings 2 to 5 only", () => {
  const observations = rows.map((row, i) => ({
    ...row, knee2: 150 + i, knee3: 151 + i, knee4: 152 + i, knee5: 153 + i,
    meanKnee2to5: 0
  }));
  delete observations[0].knee2;
  const model = fitModel(observations, ["knee1"], "meanKnee2to5");
  assert.equal(model.n, 7);
  close(predictModel(model, { knee1: 143 }), 154.5);
  assert.throws(() => fitModel(observations, ["knee2"], "meanKnee2to5"), failsWith("target_as_feature"));
});

test("singular, small, nonindependent, and unvalidatable datasets are reported", () => {
  assert.throws(() => fitModel(rows.slice(0, 3)), failsWith("insufficient_data"));
  assert.throws(() => fitModel(rows.map(row => ({ ...row, knee1: 150 }))), failsWith("constant_feature"));
  assert.throws(() => fitModel(rows.map(row => ({ ...row, hip: 2 * row.knee1 + 1 })), ["knee1", "hip"]), failsWith("dependent_features"));
  assert.throws(() => fitModel([...rows, rows[0]]), failsWith("athlete_id"));
  assert.throws(() => fitModel(rows.map((row, i) => ({ ...row, knee1: i === 0 ? 0 : 1 }))), failsWith("unstable_validation"));
  const constantOutcome = fitModel(rows.map(row => ({ ...row, speed: 8 })));
  assert.equal(constantOutcome.r2, null);
  close(constantOutcome.mae, 0);
});
