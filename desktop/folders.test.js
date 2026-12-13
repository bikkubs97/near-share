const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
test("folder preference persists, resets and handles a disconnected volume", (t) => {
  const { receiveFolders } = require("./folders");
  const dir = fs.mkdtempSync(
    path.join(require("node:os").tmpdir(), "near-folders-"),
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const folders = receiveFolders(dir, dir);
  const standard = path.join(dir, "Near Share");
  assert.equal(folders.ready(), standard);
  const custom = path.join(dir, "My files");
  fs.mkdirSync(custom);
  folders.choose(custom);
  assert.equal(receiveFolders(dir, dir).ready(), custom);
  fs.renameSync(custom, custom + "-offline");
  assert.throws(() => folders.ready());
  folders.choose();
  assert.equal(receiveFolders(dir, dir).ready(), standard);
});
