// Bundle the two JavaScript entry points alongside the compiled Swift helper.
const fs = require("node:fs");
const { execFileSync: run } = require("node:child_process");
const path = require("node:path");
const { buildSync } = require("esbuild");
const source = path.resolve(path.dirname(require("electron")), "../..");
const app = path.resolve("../dist/Near Share.app");
const resources = app + "/Contents/Resources";
const code = resources + "/app";
const plist = app + "/Contents/Info.plist";
fs.mkdirSync(path.dirname(app), { recursive: true });
run("ditto", [source, app]);
fs.mkdirSync(code, { recursive: true });
buildSync({
  entryPoints: ["main.js"],
  platform: "node",
  bundle: true,
  external: ["electron"],
  outfile: code + "/main.js",
});
fs.writeFileSync(
  code + "/package.json",
  JSON.stringify({ name: "near-share", main: "main.js", version: "1.0.0" }),
);
for (const file of ["preload.js", "index.html", "dist/ui.js", "dist/style.css"])
  fs.cpSync(file, code + "/" + file, { recursive: true });
fs.copyFileSync(
  "../NearShare/.build/release/NearShare",
  resources + "/NearShare",
);
fs.cpSync(".build/usb", resources + "/usb", { recursive: true });
fs.copyFileSync("../NearShare/UNLICENSE", resources + "/NearDrop-LICENSE");
for (const [key, value] of Object.entries({
  CFBundleName: "Near Share",
  CFBundleDisplayName: "Near Share",
  CFBundleIdentifier: "local.nearshare.desktop",
  NSUSBUsageDescription:
    "Send selected files to Android phones in USB File Transfer mode.",
  NSLocalNetworkUsageDescription:
    "Send and receive files, text and links with Quick Share on local Wi-Fi.",
}))
  run("plutil", ["-replace", key, "-string", value, plist]);
run("plutil", [
  "-replace",
  "NSBonjourServices",
  "-json",
  '["_FC9F5ED42C8A._tcp"]',
  plist,
]);
require("./app-icon")(app);
run("codesign", ["--force", "--deep", "--sign", "-", app]);
run("codesign", ["--verify", "--deep", "--strict", app]);
console.log(app);
