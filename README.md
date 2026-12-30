<div align="center">

<a href="https://github.com/ScideCodes/Warrantly/releases/latest">
  <img src="docs/media/hero.png" alt="Warrantly: every warranty is a ticket, days left counted for you" width="100%" />
</a>

# Warrantly

**Every warranty in one place. Private, on your phone.**

![Version](https://img.shields.io/github/v/release/ScideCodes/Warrantly?color=2d4ef5&label=version)
![Android](https://img.shields.io/badge/Android-APK-3ddc84?logo=android&logoColor=white)
![Expo SDK 58](https://img.shields.io/badge/Expo-SDK%2058-000020?logo=expo&logoColor=white)
![License](https://img.shields.io/badge/license-MIT-ff6900.svg)
![Languages](https://img.shields.io/badge/languages-English%20%7C%20Hungarian-8e8e93)

### [⬇ Download for Android](https://github.com/ScideCodes/Warrantly/releases/latest)

</div>

---

Keep your receipts and warranties together, one ticket per product. Warrantly counts the days left and reminds you before a warranty ends. No account, no ads, no tracking.

## Screenshots

<table>
  <tr>
    <td width="25%" valign="top">
      <img src="docs/screenshots/library.png" alt="Ticket list with days left" width="100%" />
      <br /><b>Your tickets</b><br />What is covered, what ends soon, and how many days are left.
    </td>
    <td width="25%" valign="top">
      <img src="docs/screenshots/detail.png" alt="A ticket with its serial number barcode" width="100%" />
      <br /><b>One ticket per product</b><br />Dates, price and serial barcode, with the receipt one tap away.
    </td>
    <td width="25%" valign="top">
      <img src="docs/screenshots/counter.png" alt="Proof of purchase at the counter" width="100%" />
      <br /><b>At the counter</b><br />Proof of purchase, big and clear for the shop assistant.
    </td>
    <td width="25%" valign="top">
      <img src="docs/screenshots/receipt.png" alt="The original receipt in the app" width="100%" />
      <br /><b>The original receipt</b><br />Zoom in, save it or send it, without leaving the app.
    </td>
  </tr>
  <tr>
    <td width="25%" valign="top">
      <img src="docs/screenshots/edit.png" alt="Adding a ticket" width="100%" />
      <br /><b>Quick to add</b><br />Scan a receipt, pick a file or type it in. The end date is worked out for you.
    </td>
    <td width="25%" valign="top">
      <img src="docs/screenshots/filter.png" alt="Sort and filter" width="100%" />
      <br /><b>Sort and filter</b><br />By end date, price, store or category.
    </td>
    <td width="25%" valign="top">
      <img src="docs/screenshots/settings.png" alt="Settings" width="100%" />
      <br /><b>Reminders</b><br />Pick when to be reminded, or add the dates to your calendar.
    </td>
    <td width="25%" valign="top">
      <img src="docs/screenshots/dark.png" alt="Dark mode" width="100%" />
      <br /><b>Dark mode</b><br />Follows your phone, or pick light or dark.
    </td>
  </tr>
</table>

<p align="center"><img src="assets/widget-preview.png" alt="Home screen widget" width="420" /><br /><b>Home screen widget</b><br />What ends next, or the warranties you pick. Scan and add are one tap away.</p>

## What it does

- **Days left at a glance:** covered, ending soon, or ended.
- **Receipts kept safe:** photos and PDFs open in the app, with zoom.
- **Scan receipts:** the text is read on your phone, nothing is uploaded. Product, store, date and the price with tax are filled in for you.
- **Smart autofill:** on phones with Gemini Nano, the on-device AI reads the receipt too. Other phones use the built-in rules.
- **Smart rebuild:** one tap shortens long names and fills gaps on a saved ticket. You see every change before you keep it (needs Gemini Nano).
- **Reminders:** before a warranty ends, and before the return window closes.
- **Counter mode:** the receipt full screen, at full brightness.
- **QR stickers:** print one, stick it on the item, scan to open.
- **Calendar:** end dates and return deadlines in your phone's calendar.
- **Claims:** repair notes, store contacts and a ready-to-send claim pack.
- **Home screen widget:** what ends next, or only the warranties you pick, in glass that fits any size.
- **Backup:** encrypted on your phone, then saved to your own Google Drive.
- **Lock:** PIN or fingerprint. While it is on, receipts stay out of screenshots and reminders hide product names.
- **English and Hungarian.**

## In development for Android 1.4.0

- Review each product on a receipt, give it a serial and coverage period, then save the parts together. Print a single QR label for the whole purchase.
- Open a saved ticket and choose **Check against the receipt** to compare earlier values and accept individual changes.
- Preview a redacted copy before sharing. After submitting a claim, keep the case number, evidence list and next follow-up date with the ticket.
- In Settings, choose a reminder time, check the next alert or **Move to a new phone**. Preview the file count before restoring and open a PDF afterwards.

See [the transfer and recovery guide](docs/phone-move.md) before replacing an existing library. Version 1.4.0 requires a new APK.

## Install

1. Open the [latest release](https://github.com/ScideCodes/Warrantly/releases/latest) on your phone.
2. Download the `.apk` file under **Assets** and open it.
3. If Android asks, allow your browser to install apps.

Small updates arrive inside the app. Bigger ones come as a new APK. Install it over the old one, and your data stays.

## Privacy

- Tickets and receipts stay in app storage unless you enable a backup, export, or share them. Enabled calendar and widget features can also display ticket information outside the app.
- Backups are encrypted (AES-256-GCM) before they leave the phone. Only you have the password.
- The app works offline, including receipt scanning.

Read the [privacy policy](docs/privacy.md).

## For developers

React Native 0.88, Expo SDK 58, Expo Router, TypeScript and on-device SQLite. A small Kotlin module in `modules/pdf-pages` draws PDF pages, reads text with ML Kit and talks to Gemini Nano.

Use **Node.js 24** to match CI.

```sh
npm ci
npm start
npm run typecheck
npm run lint
npm test
npm run test:recovery
```

Native modules need a development build (`npx eas-cli@latest build --platform android --profile preview`). See [development](docs/development.md) and [releasing](docs/releasing.md).

## License

[MIT](LICENSE). Made by Bence · [scide.business@gmail.com](mailto:scide.business@gmail.com) · [Website](https://bencepc.hu/warrantly/)
