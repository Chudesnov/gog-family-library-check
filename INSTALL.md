# Installation

There are two independent parts:

- **[The GOG userscript](#gog-userscript)** shows on www.gog.com what the other member of your family already owns, and sends your own list of games. Start with it: without it your list is never updated.
- **[The Steam plugin](#steam-plugin)** shows in the Steam store whether you own a game on GOG. You only need it if you buy games in Steam on Windows.

**The token** is a personal password. You get it from whoever runs the server. Everyone has their own, the same one for the userscript and the plugin. Don't publish it and don't use someone else's: the script would replace their list of games with yours.

> The links below lead to builds for the author's family. To run this for yours, see [README](README.md#using-it-for-your-own-family).

## GOG userscript

### Computer

1. Install the [Tampermonkey](https://www.tampermonkey.net) or [Violentmonkey](https://violentmonkey.github.io) extension.
2. In Chrome and Edge, open the extensions page → Tampermonkey → "Details" and turn on "Allow User Scripts". If there is no such option, turn on developer mode on the extensions page.
3. Open [the script](https://chudesnov.github.io/gog-family-library-check/gog-family-library-check.user.js) and confirm the installation.
4. [Enter the token](#entering-the-token).

### iPhone and iPad (iOS 15.1+)

1. Install [Userscripts](https://apps.apple.com/app/userscripts/id1463298887) and open the app once.
2. Settings → Safari → Extensions → Userscripts: turn it on and allow access to `gog.com` and `fly.dev` (or to all websites).
3. Open [the script](https://chudesnov.github.io/gog-family-library-check/gog-family-library-check.user.js) in Safari, then the extensions menu → Userscripts → install.
4. [Enter the token](#entering-the-token).

### Entering the token

1. Sign in to www.gog.com with **your own** account. Don't sign in to someone else's in a browser that has your token: the sync would replace your list with theirs.
2. Open the account menu (on a phone: the burger menu → your profile) and choose "Family library".
3. Paste the token and press "Save". If the userscript manager asks about access to an address on `fly.dev`, allow it.
4. It should say "Done". You can change the token in the same place.

From then on your list is sent automatically when you visit GOG, about once a day.

### Updating and removing

The script updates itself. If you don't want to wait, check for updates in the userscript manager or open the script link again. If you have a version older than 1.6.0, install it once more from the link; the token is kept.

Remove the script in the userscript manager.

## Steam plugin

It runs on [Millennium](https://steambrew.app) 3.4.0 or later. That is an unofficial framework that modifies the Steam client and may break after Steam updates.

### Installing (Windows)

1. Close Steam, download the [Millennium](https://docs.steambrew.app/users/getting-started/installation) installer and run it. Then start Steam once and close it again.
2. Download the [zip](https://chudesnov.github.io/gog-family-library-check/gog-family-library-check-millennium.zip), open it and drag the `gog-family-library-check` folder into `C:\Program Files (x86)\Steam\millennium\plugins\`. If Steam is installed elsewhere, look for `millennium\plugins` there.
3. Check that `plugin.json` is directly inside `plugins\gog-family-library-check\`. "Extract All" in Windows adds an extra nested folder, and the plugin won't load with it.
4. Start Steam. In the Steam menu at the top left open Millennium → Plugins, turn on GOG Family Library Check, press "Save Changes" and agree to reload.
5. In the same place press the down arrow to the right of the plugin → "Configure" (or Ctrl+2 in the main Steam window). Paste your token, the same as in the userscript, and save.
6. Open the store page of a game that one of you owns on GOG: "Already on GOG" should appear above the purchase button.

The token is stored as plain text in `Steam\config\gog-family-library-check\settings.json`. The store page never receives it.

### Updating

The plugin doesn't update itself. Close Steam, delete the `plugins\gog-family-library-check` folder and put the new one from [the same zip](https://chudesnov.github.io/gog-family-library-check/gog-family-library-check-millennium.zip) in its place. The token is kept. Delete `gog-family-library-check.star` left by versions before 1.1.0, or the plugin will load twice.

### Removing

Turn the plugin off in Millennium, close Steam and delete the folders `Steam\millennium\plugins\gog-family-library-check` and `Steam\config\gog-family-library-check`. To remove Millennium itself, run its installer again.

### If something breaks

1. Steam starts but the notice is missing: update Millennium by running the installer again. Your settings are kept.
2. That didn't help: turn the plugin off and check that the store works without it. If you are on the Steam beta, go back to the stable version.
3. Steam doesn't start: remove Millennium with its installer and wait for a new version. This doesn't affect your games or Steam itself.
4. Logs: Millennium → Logs → GOG Family Library Check. Every game page should add `[webview] app …` lines there.
