# Releasing

The Android runtime follows the version in app.json. The 1.4.0 PDF viewer needs a new APK. Older 1.3.0 builds stay on preview. The EAS preview profile now tracks staging and production builds track production. Map those channels to separate branches before the first release. Owner builds have updates disabled.

## Android

Run Device test on the exact commit. Use Release APK without the release option for a build artifact. Only an exact version tag such as `v1.4.0` or a manual release can publish. The latest emulator run on that commit must pass.

## JavaScript and asset updates

Use a clean checkout of a pushed commit with Node 24, dependencies installed and Expo types generated. Stage and production use the same production environment. Each publication creates a GitHub prerelease under `ota/` with its group ID and commit. An APK path may be supplied as the last argument.

1. Rehearse locally with `DRAFT=1 bash scripts/ota-release.sh "Description"` or `bash scripts/ota-release.sh --dry-run "Description"`. Both exit before contacting GitHub or Expo.
2. Stage with `bash scripts/ota-release.sh "Description"`. Test that group on a staging build.
3. Promote with `PROMOTE_GROUP=<staged-group-id> bash scripts/ota-release.sh "Description"`. The script checks the exact staging tag and emulator result, then republishes the tested group.

## 1.0.0

- New application ID `dev.warrantly.app` (was `dev.warrantly.prototype`). It installs as a new app beside the beta;
  testers restore from their Drive backup. It needs its own signing key and its own Android OAuth client
  (package + SHA-1) in Google Cloud, or Drive sign-in fails.
- Gmail import is off (`src/features.ts`) in public builds, which do not request `gmail.readonly`. With
  it off, sign-in asks only for `drive.file`. See `docs/gmail-verification.md`.
- 1.0.0 is a full release: create it with `gh release create` without `--prerelease`, APK attached.

## Signing

- APKs are built on GitHub Actions, not EAS: the EAS free plan ran out of Android builds in November 2026, and Actions
  minutes are free now that the repository is public.
- The release key for `dev.warrantly.app` is `warrantly-release.jks` (alias `warrantly`), kept outside the repository
  in the maintainer's `Documents/Warrantly keys` folder with its password. Keep an offline copy: an APK update signed
  with any other key will not install over 1.0.0.
- The workflow reads it from the repository secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD` and
  `ANDROID_KEY_ALIAS`.
- Its SHA-1 `38:56:43:77:E1:64:1E:59:AD:9E:B5:97:D4:01:F4:50:71:85:9F:24` is registered as the Android OAuth client
  "Warrantly Release" in Cloud project `warrantly-514408`; Drive sign-in fails in builds signed with any other key.
- EAS also holds a keystore for `dev.warrantly.app` that it generated in November 2026. It was never used for a
  published APK. Before building on EAS again, upload `warrantly-release.jks` with `npx eas-cli@latest credentials`.

## Release checks

- No keys, tokens, keystores or real mail in the tree or in history (checked again for 0.9.0, 14 Nov 2026).
- Security review for 0.9.0: links from stored data open only web, mail and phone addresses; Android app backup is
  off; reminder text is hidden on a locked screen; imported files and backups are size- and type-checked.
- Known, not shipped in the app: a moderate `minimatch` advisory in Expo's build-time fingerprint tool.
- The Google web client ID in `src/google.ts` is a public identifier that ships inside the app.
- Fixtures use placeholders (`user@example.com`, "Teszt Elek", "Minta utca").
- Licence: MIT (`LICENSE`).
