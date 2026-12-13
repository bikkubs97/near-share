# Near Share for macOS

I vibe coded Near Share as a hobby project for personal use. I built it for simple, everyday tasks like sending a photo from my Android phone to my Mac or sharing a PDF back over Wi-Fi. It’s experimental, so keep a copy of anything important.

![Near Share for macOS showing file sharing, clipboard and links, receive instructions, and save location](assets/near-share-screenshot.png)

## Install on Mac

Download the latest **Near Share.dmg** from the repository’s [latest release](../../releases/latest), open it, then drag **Near Share.app** to Applications. This build is for Apple Silicon Macs.

The app is ad hoc signed and is not notarized. The first time macOS blocks it, open **System Settings → Privacy & Security**, scroll to Security, then choose **Open Anyway** beside the Near Share notice. Confirm **Open** when prompted. Only do this for a build you trust.

## Run from source

Requirements are macOS 13 or later, Node.js with npm, Swift 5.9 or later, Xcode Command Line Tools and Homebrew. In Terminal, go to the project folder and run:

```sh
brew install libmtp
(cd NearShare && swift build -c release)
cd desktop
npm ci
npm run usb
npm start
```

This starts the development version of Near Share. Leave Terminal open while using it. To start it again later, run `cd desktop && npm start`. Packaging the downloadable app uses `npm run package` from `desktop`.

## Send files to Android over USB

1. Unlock your phone and connect it using a USB data cable. Allow the accessory on your Mac if prompted.
2. Tap the Android USB notification and select [File Transfer](https://support.google.com/android/answer/9064445?hl=en).
3. Drop one or more files into Near Share. Under **USB cable**, click **Send to** or **Send all to** beside your phone’s name.
4. Keep the phone unlocked until the transfer finishes. Open **Download → Near Share** on the phone to find the files.

USB uses Android’s Media Transfer Protocol (MTP) directly. It works without Finder, Wi-Fi or USB debugging. If the phone is missing, close other Android file transfer apps, reconnect the cable and click the refresh button beside **USB cable**. Use Quick Share for transfers from Android to Mac and for text or links.

## Share files over Wi-Fi

1. Connect both devices to the same trusted Wi-Fi network. Your Mac is visible to everyone on that network while the app runs.
2. On Android, select a file and tap **Share → Quick Share**, then choose your Mac. To send from the Mac, open **Quick Share → Receive** on Android and drop one or more files into Near Share. You can also click the drop area and use Command-click or Shift-click to select files.
3. Compare the codes on both devices before accepting the transfer.

Use **Add files** to extend the selection or the × next to an individual file to remove it. Click **Send to** followed by the device name to send the selected files in one request. Files with matching names get numbered in the transfer. Originals stay unchanged. Compress folders before sharing.

The app looks for Quick Share receivers as soon as the window opens. It keeps discovery active for 15 seconds after you hide an idle window, so nearby devices are still available if you reopen it quickly. It continues listening for incoming shares.

During a file transfer, the progress bar shows percentage, bytes transferred, current transfer speed and estimated time remaining. Speed depends on the Wi-Fi network, signal and devices. USB transfers also show progress and speed.

Received files go to `~/Downloads/Near Share`. Click the folder name to open it in Finder, **Change…** to choose another folder, or **Use default** to reset it.

## Share text and links

Use the built-in Quick Share on Android. No companion app or pairing is required.

- **Mac to Android** — Paste text or a web link into **Clipboard & links**, click **Choose device**, and select your phone. For files, open **Quick Share → Receive** on Android and click **Send to** beside the phone when it appears. You can also scan the QR code shown in the file-sharing panel. With files selected, scanning the code starts the transfer to that phone.
- **Android to Mac** — Select text or a link and tap **Share → Quick Share**. Choose the Mac, check the code and accept the request. Click **Copy** under **Received** to put the item on the Mac clipboard.

Each transfer is initiated manually. The app keeps up to eight received text items in memory until you clear them or quit.

## History

Scroll below **Save to** to see the latest 50 transfers on this Mac. Each entry shows direction, device, time and status. Select **View files** for the names in a batch. The history stores filenames and sizes locally. Text and link entries omit their contents. **Clear history** leaves the files themselves and the current clipboard untouched.

## Build a release

Run `npm run package` inside `desktop` to build the app. Release builds are published as a DMG by the GitHub Actions workflow when changes are pushed to the main branch. Each successful build replaces the latest release and its previous DMG.

The Electron and React code lives in `desktop/`. The Swift helper in `NearShare/` adapts [grishka/NearDrop](https://github.com/grishka/NearDrop) at commit `add655c`. See the [original license](NearShare/UNLICENSE).

[Flash On app icon](https://icons8.com/icon/13686/flash-on) by [Icons8](https://icons8.com).
