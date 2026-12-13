const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { batch, historyStore } = require("./transfers");
test("multiple files retain order and total, repeated paths are skipped", () => {
  const a = __filename,
    b = path.join(__dirname, "ui.jsx");
  const selection = batch([a, b, a]);
  assert.deepEqual(selection.paths, [a, b]);
  assert.equal(selection.size, fs.statSync(a).size + fs.statSync(b).size);
  assert.throws(() => batch([a, __dirname]), /files only/);
});
test("history is bounded, survives reload, and excludes sensitive fields", (t) => {
  const dir = fs.mkdtempSync(
    path.join(require("node:os").tmpdir(), "ns-history-"),
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "history.json");
  const store = historyStore(file);
  for (let i = 0; i < 52; i++)
    store.record({
      direction: "Received",
      device: "Phone " + i,
      status: "Completed",
      files: ["/private/a", "b"],
      paths: ["/private/a", "/private/b"],
    });
  store.record({
    direction: "Sent",
    device: "Phone",
    status: "Completed",
    kind: "Link",
    text: "secret",
    label: "secret",
  });
  const reload = historyStore(file);
  assert.equal(reload.list().length, 50);
  assert.equal(reload.list()[0].kind, "Link");
  assert.deepEqual(reload.list()[1].files, ["a", "b"]);
  assert.deepEqual(reload.list()[1].paths, ["/private/a", "/private/b"]);
  assert.deepEqual(reload.list()[1].paths, ["/private/a", "/private/b"]);
  assert.doesNotMatch(fs.readFileSync(file, "utf8"), /secret/);
  reload.clear();
  assert.deepEqual(historyStore(file).list(), []);
});
