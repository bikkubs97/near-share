const fs = require("node:fs");
const path = require("node:path");

function batch(paths) {
  const unique = [...new Set(paths)];
  const files = unique.map((file) => {
    const stat = fs.statSync(file);
    if (!stat.isFile())
      throw Error("Select files only. Compress folders before sharing.");
    fs.accessSync(file, fs.constants.R_OK);
    return { name: path.basename(file), size: stat.size };
  });
  return {
    paths: unique,
    files,
    size: files.reduce((sum, f) => sum + f.size, 0),
  };
}

function historyStore(file) {
  let entries = [];
  if (file && fs.existsSync(file)) {
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!Array.isArray(saved)) throw Error("Invalid transfer history");
    entries = saved.slice(0, 50);
  }
  function save(next) {
    if (file) {
      fs.writeFileSync(file + ".tmp", JSON.stringify(next), { mode: 0o600 });
      fs.renameSync(file + ".tmp", file);
    }
    entries = next;
    return entries;
  }
  return {
    list: () => entries,
    clear: () => save([]),
    remove(index) {
      if (!Number.isInteger(index) || index < 0 || index >= entries.length) return entries;
      return save(entries.filter((_, i) => i !== index));
    },
    restore(snapshot) {
      if (!Array.isArray(snapshot)) throw Error("Invalid history snapshot");
      return save(snapshot.slice(0, 50));
    },
    record({ direction, device, status, files = [], paths = [], size = 0, kind }) {
      // Only persist display metadata. Keep message bodies and paths out of history.
      const entry = {
        time: Date.now(),
        direction,
        device,
        status,
        files: files.map((name) => path.basename(name)),
        paths: paths.length === files.length ? paths : [],
        size,
        kind: files.length ? "Files" : kind === "Link" ? "Link" : "Text",
      };
      return save([entry, ...entries].slice(0, 50));
    },
  };
}
module.exports = { batch, historyStore };
