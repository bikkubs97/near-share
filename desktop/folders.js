const fs = require("node:fs");
const path = require("node:path");

function receiveFolders(downloads, userData) {
  const standard = path.join(downloads, "Near Share");
  const file = path.join(userData, "receive-folder.json");
  function current() {
    return fs.existsSync(file)
      ? JSON.parse(fs.readFileSync(file, "utf8"))
      : standard;
  }
  function validate(folder) {
    if (folder === standard) fs.mkdirSync(folder, { recursive: true });
    if (!fs.statSync(folder).isDirectory()) throw Error("Choose a folder");
    fs.accessSync(folder, fs.constants.W_OK);
    return folder;
  }
  function choose(folder = standard) {
    validate(folder);
    if (folder === standard) {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    } else {
      fs.writeFileSync(file + ".tmp", JSON.stringify(folder), { mode: 0o600 });
      fs.renameSync(file + ".tmp", file);
    }
  }
  return { standard, file, current, choose, ready: () => validate(current()) };
}
module.exports = { receiveFolders };
