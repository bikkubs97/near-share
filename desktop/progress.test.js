const test = require("node:test");
const assert = require("node:assert/strict");
const { transferStats, duration } = require("./progress");
test("progress, smoothed rate and remaining time", () => {
  const start = transferStats(null, { bytes: 0, total: 40000000, elapsed: 0 });
  assert.equal(start.seconds, null);
  const half = transferStats(start, {
    bytes: 20000000,
    total: start.total,
    elapsed: 2,
  });
  assert.equal(half.percent, 50);
  assert.equal(half.rate, 10000000);
  assert.equal(half.seconds, 2);
  const end = transferStats(half, {
    bytes: start.total,
    total: start.total,
    elapsed: 3,
  });
  assert.equal(end.percent, 100);
  assert.ok(end.rate > half.rate && end.rate < 20000000);
  assert.equal(end.seconds, 0);
  assert.equal(duration(65), "1m 5s left");
  assert.equal(transferStats(end, half), end);
  assert.equal(
    transferStats(null, { bytes: 0, total: 0, elapsed: 0 }).percent,
    0,
  );
});
