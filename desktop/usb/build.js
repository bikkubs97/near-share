const { execFileSync: run } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const out = path.resolve(__dirname, "../.build/usb");
const prefix = (name) =>
  run("brew", ["--prefix", name], { encoding: "utf8" }).trim();
const mtp = prefix("libmtp"),
  usb = prefix("libusb");
const exe = path.join(out, "NearUSB");
fs.mkdirSync(out, { recursive: true });
run(
  "clang",
  [
    "-O3",
    "-fobjc-arc",
    "-Wall",
    "-framework",
    "Foundation",
    "-I" + mtp + "/include",
    "-I" + usb + "/include/libusb-1.0",
    path.join(__dirname, "main.m"),
    "-L" + mtp + "/lib",
    "-L" + usb + "/lib",
    "-lmtp",
    "-lusb-1.0",
    "-Wl,-headerpad_max_install_names",
    "-o",
    exe,
  ],
  { stdio: "inherit" },
);
const libs = [
  ["libmtp", mtp, "libmtp.9.dylib"],
  ["libusb", usb, "libusb-1.0.0.dylib"],
];
for (const [name, base, filename] of libs) {
  const dest = path.join(out, filename);
  fs.copyFileSync(path.join(base, "lib", filename), dest);
  fs.chmodSync(dest, 0o755);
  fs.copyFileSync(
    path.join(base, "COPYING"),
    path.join(out, name + "-LICENSE"),
  );
  run("install_name_tool", ["-id", "@loader_path/" + filename, dest]);
}
// Resolve both libraries from the signed bundle, without Homebrew on the target Mac.
for (const file of [...libs.map((x) => path.join(out, x[2])), exe]) {
  const linked = run("otool", ["-L", file], { encoding: "utf8" })
    .split("\n")
    .slice(1);
  for (const [, , name] of libs) {
    const old = linked
      .find((line) => line.includes("/" + name + " ("))
      ?.trim()
      .split(" ")[0];
    if (old && !old.startsWith("@loader_path/"))
      run("install_name_tool", ["-change", old, "@loader_path/" + name, file]);
  }
  run("codesign", ["--force", "--sign", "-", file]);
}
