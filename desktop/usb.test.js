const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { runUSB } = require("./usb");

function fixture(t, events) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "near-usb-"));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const exe = path.join(dir, "helper");
  fs.writeFileSync(exe, `#!${process.execPath}
process.stdin.resume();
for (const event of ${JSON.stringify(events)}) console.log(JSON.stringify(event));
`, { mode: 0o700 });
  return exe;
}

test("USB batch reports progress and destination names in order", async (t) => {
  const files = ["ദൂരദർശിനി.pdf", "photo (1).jpg"];
  const events = [{ kind: "progress", sent: 10 }, ...files.map(name => ({ kind: "file", name }))];
  const exe = fixture(t, [...events, { kind: "done", files }]);
  const seen = [];
  const job = runUSB(exe, { cmd: "send" }, event => seen.push(event));
  assert.deepEqual(await job.promise, files);
  assert.deepEqual(seen, events);
});

test("USB disconnect preserves the completed part of a batch", async (t) => {
  const exe = fixture(t, [{ kind: "file", name: "first.pdf" }, { kind: "error", message: "Disconnected" }]);
  await assert.rejects(runUSB(exe, { cmd: "send" }).promise, {
    message: "Disconnected", completed: ["first.pdf"], canceled: false,
  });
});
