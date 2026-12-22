# Square Android (experimental)

Minimal native Android shell for a Square HTTPS instance. Migrated from the former
Community Platform WebView design, with the existing `com.community.app` application ID
retained for potential update continuity. Existing installed APKs also require a matching
signing certificate to update in place.

The web app owns authentication through its normal cookies. This wrapper has no JavaScript
token bridge, no native login, no push notifications and no offline-content guarantee.
Only the configured HTTPS origin is allowed within the WebView. Other HTTPS links open
in the system browser. Switching servers clears WebView cookies and storage globally.

## Debug build

Use JDK 17 and Android SDK platform 36 (Android 16), which Google Play
requires as target for new apps and updates. The original Gradle 8.11.1 wrapper
(script, JAR and distribution properties) is included. No global Gradle install
is required.

```sh
cd apps/mobile-android
./gradlew testDebugUnitTest assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

For a LAN server such as `https://192.168.1.121:3443`, install and verify the
local CA on the test device first. Only debug builds trust user-installed CAs;
release builds retain platform TLS verification. Never bypass certificate errors.

If the instance cannot be loaded, the app shows the reason instead of a blank
page, with "Try again" and (in the generic app) "Change server". A LAN server
with Caddy's `tls internal` needs its root certificate
(`caddy-data/caddy/pki/authorities/local/root.crt`) installed on the device under
Settings → Security → Encryption & credentials → Install a certificate → CA
certificate. Accepting a browser warning in Chrome does not make the app trust it.

Release tasks fail unless all four signing environment variables are supplied:
`KEYSTORE_PATH`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, `KEY_PASSWORD`.
No keystores or credentials belong in Git. No public APK distribution is enabled.

## Acceptance still pending

- Generate and test the APK in an Android SDK environment.
- Verify login, reload/session persistence, logout, URL switching and external links
  on a device, including reinstall/update signing compatibility.
- Confirm production APK signing, versioning and release distribution separately.

Tracks [Square #59](https://github.com/fgna/square/issues/59).

## White-label APK for an independent community

Build from the same sources with an independent Android application ID, launcher
name and pinned HTTPS origin. Example (replace the URL with the actual Turbo Mathe
HTTPS origin before running):

```sh
cd apps/mobile-android
./gradlew testDebugUnitTest
./gradlew assembleDebug \
  -PcommunityName="Turbo Mathe" \
  -PcommunityAppId="de.turbomathe.app" \
  -PcommunityUrl="https://YOUR-TURBO-MATHE-DOMAIN"
```

The resulting `app/build/outputs/apk/debug/app-debug.apk` installs as a separate
Android app, opens the configured instance directly, and does not display the
generic server URL setup screen. The standard build without properties remains
the shared Square app. Use a distinct and stable package ID per community;
changing it creates a new installation. Ensure a trusted HTTPS certificate.

## Community-owned branding and versions

Use `-PcommunityResDir=/absolute/path/to/community/android/res` for an external
resource overlay in both debug and release builds. The directory must contain
`drawable/ic_launcher_foreground.xml` and `values/colors.xml` with the
`ic_launcher_background` color. Keep all community artwork in its own repository.
No tracked Square resource is replaced; building without the property uses the
shared icon again.

Use `-PcommunityVersionCode=2` and `-PcommunityVersionName=1.0.1` for updates.
Version codes must be integers from 1 through 2100000000. Existing builds retain
their default versionCode 1 and versionName 1.0.

For a complete separate-repository configuration, build helper, release/download
procedure and synthetic icon example, see
[Community-owned Android build](../../examples/android-community/README.md).
The helper uses Python 3 and the included Gradle wrapper, preserves community
identity for tests and builds, and writes a named APK plus SHA-256 sidecar.

Build-contract tests (no Android SDK needed):

```sh
python3 -m unittest discover -s apps/mobile-android/tests -v
```

These tests verify orchestration, config rejection and artifact checksums using
synthetic APK bytes. They do not compile Android code, verify resource merging,
verify release signatures or replace device acceptance. Run the real Gradle unit
and APK builds for both generic and branded configurations before integration.

**Release:** supply signing credentials via the documented environment variables
and use `assembleRelease`. Keep the same signing key, application ID and
incrementing versionCode for updates. No public APK distribution is configured.

## Background audio (#127)

When a member starts an audio file in the WebView, the app requests a
`mediaPlayback` foreground service. The existing WebView audio element remains
responsible for playback, position, access checks and audio focus; the service
keeps the app foreground-prioritized and provides a notification with Stop
(where Android permits notifications). Pausing, ending, removing the player,
leaving the document or closing the app releases the service. No playback is
started by the service or by switching apps. Embedded video and external
players are outside this first audio-only slice.

This path requires WebView's origin-scoped message and document-start support.
Neither the service nor the bridge downloads media or bypasses signed links.
Android/WebView may still interrupt playback (e.g. audio-focus loss, forced app
stop or renderer termination); reliable playback on screen lock and app switch
must be accepted on a real device before claiming coverage. If Android refuses
a foreground-service start, normal WebView playback remains available.

Focused bridge regression tests (no SDK):

```sh
node --test apps/mobile-android/tests/background-audio.test.mjs
```

Device acceptance: build the APK using the commands above, open a synthetic
music attachment, start playback, switch to another app and lock the screen
for at least 30 seconds. Verify sound continues, unlock and return, verify
position advanced without restarting, then pause or use Stop in the notification.
Repeat with an unplayed/paused audio file and verify nothing starts. Confirm the
notification disappears after stop/end and after leaving the document. Record
Android version, WebView version, candidate SHA and observed results in #127.

## Reading aloud

Android's WebView has no `speechSynthesis`. For pages of the configured server
the app therefore offers `SquareSpeech`, a message object in the main frame:

| Page sends (JSON string) | App answers |
| --- | --- |
| `{"type":"voice"}` | `{"type":"voice","german":true}` once a German voice is installed on the device, else `false` |
| `{"type":"speak","id":1,"text":"…"}` | `{"type":"done","id":1}` when the text ends, is stopped or cannot be read |
| `{"type":"stop"}` | the running text's `done` |

Only voices that work without a network are used, so no text leaves the device.
The engine starts with the first request, stops when the app goes to the
background and closes with it. Texts are limited to 2,000 characters.

Device acceptance: with a German voice installed (Settings → Accessibility →
Text-to-speech), open a plugin that reads aloud, start and stop a text, repeat in
flight mode, then switch apps while a text is read and verify it stops. Remove
the German voice and verify that the page offers no reading.
