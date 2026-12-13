const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync: run } = require("node:child_process");

function installIcon(app) {
  const resources = path.join(app, "Contents", "Resources");
  const mark = path.join(__dirname, "assets", "flash-on.png");
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "near-icon-"));
  const set = path.join(temp, "Flash.iconset");
  try {
    fs.mkdirSync(set);
    const source = path.join(temp, "blue.png");
    run("swift", [path.join(__dirname, "icon-background.swift"), mark, source]);
    for (const size of [16, 32, 128, 256, 512]) {
      for (const scale of [1, 2]) {
        const pixels = String(size * scale);
        const filename = `icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`;
        run("sips", ["-z", pixels, pixels, source, "--out", path.join(set, filename)]);
      }
    }
    run("iconutil", ["-c", "icns", set, "-o", path.join(resources, "FlashBlue.icns")]);
    run("plutil", ["-replace", "CFBundleIconFile", "-string", "FlashBlue.icns",
      path.join(app, "Contents", "Info.plist")]);
    fs.copyFileSync(path.join(__dirname, "assets", "Credits.html"), path.join(resources, "Credits.html"));
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}
module.exports = installIcon;
