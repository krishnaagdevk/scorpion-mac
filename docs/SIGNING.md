# Code signing

Free alternative that needs no certificate: the Microsoft Store, see [STORE.md](STORE.md).

Unsigned Windows `.exe` files trigger SmartScreen ("Windows protected your PC") and many antivirus
warnings; unsigned Mac apps will not open at all on current macOS. Sign every public build.

## Windows

1. Buy a code-signing certificate (OV is cheaper, EV removes SmartScreen warnings faster) or use a
   cloud signing service. Export it as a `.pfx`.
2. Build with the certificate in the environment (never commit it):

   ```powershell
   $env:CSC_LINK = "C:\secure\sidenote-cert.pfx"
   $env:CSC_KEY_PASSWORD = "the-password"
   npm run build:win:public
   ```
   electron-builder signs automatically when `CSC_LINK` is set.
3. Check: right-click the `.exe` -> Properties -> Digital Signatures.

## Free signing: SignPath Foundation (no-paywall build only)

`build-no-paywall.yml` signs the Windows files through SignPath once the settings below exist. Until
then the steps are skipped and the build is unsigned. Terms: https://signpath.org/terms.html

### Must be true before applying

- [ ] The repository is public. Check the git history for secrets first.
- [ ] A `LICENSE` file exists (`package.json` says MIT, but there is no file).
- [ ] No proprietary parts. The licence-lock code in `src/services/license` ships in this build too,
      switched off; ask SignPath whether that and the paid build are acceptable.
- [ ] The project uses the app's name. SignPath requires product name = project name; the files say
      InterviewNote, but the README and repository still say Sidenote / Scorpion.
- [ ] A public release exists, and its page describes what the app does, including that it hides
      its windows from screen capture.
- [ ] A privacy policy says what is sent where (audio, screenshots and prompts go to speech and AI
      providers). SignPath also wants it shown during installation, with a way to turn this off.
- [ ] Two-factor login is on for GitHub and SignPath.

SignPath also expects a project with some public reputation, and may refuse any project.

### After approval

1. In SignPath, link the GitHub.com trusted build system, and set the artifact configuration to a
   zip file holding `InterviewNote-personal.exe` and `InterviewNote-personal-Setup.exe`.
2. In GitHub -> Settings -> Secrets and variables -> Actions, add the secret `SIGNPATH_API_TOKEN`
   and the variables `SIGNPATH_PROJECT_SLUG`, `SIGNPATH_POLICY_SLUG`, `SIGNPATH_ORGANIZATION_ID`.
3. Push a `v*` tag and approve the request in SignPath within an hour. The build fails if the
   returned files are not validly signed.
4. Add this to the README and the download page (not before approval, it would be untrue):

   > **Code signing policy**: Free code signing provided by [SignPath.io](https://signpath.io),
   > certificate by [SignPath Foundation](https://signpath.org). Committers, reviewers and
   > approvers: [krishnaagdevk](https://github.com/krishnaagdevk). Privacy policy: (link)

Only the two downloaded files are signed, not the app `.exe` packed inside them. A new signature can
still show a SmartScreen warning until it has built up reputation.

### Application draft

> InterviewNote is an Electron desktop assistant for interviews and meetings. It transcribes microphone
> and system audio, reads screenshots the user takes, and sends them to AI providers the user
> chooses to get suggested answers and notes. By default its windows are excluded from screen
> capture and hidden from the taskbar. We ask to sign the free build only. A separate paid build
> from the same repository adds a licence check; it would not be submitted for signing.

## macOS

Needs an Apple Developer account. `package.json` already enables the hardened runtime and the
microphone entitlement (`build/entitlements.mac.plist`). Set `CSC_LINK` / `CSC_KEY_PASSWORD` for the
Developer ID certificate and notarize (`APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`),
then `npm run build:mac`. This path is configured but has not been run on a Mac.

### Free: keep permissions across rebuilds

Without a certificate every build has a new signature, so macOS treats it as a different app: Screen
Recording still looks switched on, but no longer counts. A self-made certificate avoids that. It does not
remove the "unidentified developer" warning.

1. On the build Mac: **Keychain Access > Certificate Assistant > Create a Certificate**. Name
   `InterviewNote Signing`, type **Self Signed Root**, certificate type **Code Signing**.
2. Build with `MAC_SIGN_IDENTITY="InterviewNote Signing" ./script.sh`, always with the same certificate.
   Keep a private backup of it; never commit it.
3. Install the build, remove the old InterviewNote entry under Screen Recording, and allow it once more.

## Notes

- The Windows build is a portable `.exe`; signing it is still worthwhile. Consider the NSIS installer
  (`npm run build:installer`) for a normal install experience.
- electron-builder 24 is kept on purpose: newer majors move some `win` options and need config edits.
