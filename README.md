# GOG Family Library Check

Shows on www.gog.com which games the other member of your family already owns, and in the Steam client whether you own a game on GOG or can buy it there. For two GOG accounts, each with its own token.

- `src/` — API: Node 26 LTS, `node:sqlite`, no runtime dependencies.
- `userscript/` — script for Tampermonkey, Violentmonkey and [Userscripts](https://github.com/quoid/userscripts) (Safari, iOS).
- `millennium-plugin/` — plugin for the Steam client, built on [Millennium](https://steambrew.app).

**To install, update or remove** either part, see [INSTALL.md](INSTALL.md).

## Using it for your own family

The builds linked from INSTALL.md talk to the author's server and are useless without a token for it. For your own:

1. Fork the repository and [deploy the API](#deploying-to-flyio).
2. In your fork, replace the `chudesnov.github.io` links in `INSTALL.md` and in the userscript's `@updateURL` and `@downloadURL`.
3. Set up [the CI build](#development) with your API address.
4. Prices are for Czechia in CZK. For another country change `COUNTRY` and `CURRENCY` in `src/gog.ts`.

## What the userscript's labels mean

The language follows GOG's "Language & currency" setting (en, de, es, fr, pl, ru, zh), English otherwise.

| Label | Meaning |
|---|---|
| … owns this | the product ID is in their list |
| … owns part of this | they own another edition listed on the game's page |
| … owns another edition | the API found another edition that GOG's page doesn't mention |
| …: not found | the ID is not in their list; the age of the data is shown next to it |
| Not checked | no data, or the ID is unknown |

If this exact product is in their list, the buy buttons on the game page turn grey and "Add to cart" becomes "Buy again". They still work.

The catalogue and the wishlist only mark matches. In the wishlist the mark is an icon of two people before the title, half-transparent if they only own another edition. If there is no data or it is over 7 days old, a warning appears above the list and a red dot on the menu button. Where GOG's menu is not available, a round button at the bottom right replaces the menu item.

## Limitations

- **Bundles.** GOG lists both a purchased bundle and everything in it, so games bought in a bundle are also recognised on their own. The reverse doesn't work: the page doesn't say what a bundle contains, so a bundle of games bought separately may get "not found". Editions of a single game are the exception, as its page lists them.
- **Checkout.** The checkout page has no IDs, so the script loads the page of each game in the cart once and remembers its ID and editions. If that fails, it says "Not checked".
- **Other editions** are looked up through the API only when you open a game page or the checkout; the answer is kept for 7 days. GamesDB sometimes keeps editions apart: for example, the original 2015 release is not found from the Witcher 3 GOTY page.
- The catalogue, wishlist and mini cart take editions into account only if the game's page was opened before or the game was in the cart.
- GOG's endpoint and markup are unofficial and may change.

## Steam plugin

Shows a notice above the purchase buttons on a game's store page, styled like Steam Family's own. If the game is on sale at GOG, a card with the price and discount appears instead. See [INSTALL.md](INSTALL.md#steam-plugin) for installation.

The notice follows the language of the store page, the settings follow the Steam client (en, de, es, fr, pl, ru, zh), English otherwise.

| Notice | Meaning |
|---|---|
| Already on GOG: you own it / … owns it / you and … both own it | any edition of this game has been bought; a purple label appears on the purchase box |
| Buy … on GOG, with price and discount | the cheapest edition, price for Czechia; the link opens in the browser |
| Not currently sold on GOG | editions are known but can't be bought |
| Not found on GOG | GamesDB knows no such edition |
| GOG: unknown | an error, no network or token, a DLC, a soundtrack or an unreliable match |

After being idle the server takes about 5 seconds to wake up, so "checking…" may stay for up to 20 seconds: if the first request doesn't make it, the plugin asks once more by itself. If a library is not loaded or is over 7 days old, the notice says so. The plugin doesn't update the libraries, the userscript on gog.com does.

**Building.** Needs Node and, for the tests, `luajit` with `lua-cjson`.

```sh
cd millennium-plugin
npm ci
npm run typecheck && npm test
API_URL=https://… npm run build   # the folder dist/gog-family-library-check
```

## How the API matches games

`GET /v1/steam/:appid` and `GET /v1/gog/:id`, authorised with the same tokens. The sources are unofficial: GamesDB, `api.gog.com`, `catalog.gog.com`.

1. GamesDB gives the GOG IDs of all editions (cached for 30 days, "not found" for 7).
2. Packs that contain only this game, editions from GOG's page and products with exactly the same title and developer are added: GamesDB often doesn't link them to the game.
3. Availability and the price in Czechia are checked separately (cached for 12 hours).

Errors are not cached and give `unknown`. `ownedByMe` and `ownedByPartner` are `null` when there is no certain answer. If GOG takes longer than 3.5 seconds, the answer is `unknown` with `reason: "timeout"`, and the search goes on in the background.

## Development

```sh
npm ci
npm test
npm run typecheck
API_URL=https://… npm run build:userscript   # dist/gog-family-library-check.user.js
```

**CI build.** GitHub Actions checks every PR. After a merge into `main` it inserts the API address and publishes the userscript and the plugin zip to GitHub Pages (Settings → Pages → Source: GitHub Actions). The address comes from the repository secret `API_URL` (Settings → Secrets and variables → Actions), for example `https://name.fly.dev`. Everyone can see it in the published files, but the API returns nothing without a token. Users get a userscript update only if `@version` has grown, so raise it when the address changes too.

## Deploying to Fly.io

The app name determines the API's URL. It is not in the sources; for builds set the `API_URL` secret, see "CI build".

```sh
APP=...   # app name
fly apps create "$APP"
fly volumes create data -s 1 -r fra -a "$APP"
fly secrets import --stage -a "$APP"   # NAME=value lines, then Ctrl+D
fly deploy --ha=false -a "$APP"        # --local-only if Fly's builder is unavailable
```

Secrets: `USER_A_NAME`, `USER_A_TOKEN`, `USER_B_NAME`, `USER_B_TOKEN`. To generate a token: `openssl rand -base64 32 | tr '+/' '-_' | tr -d '='`.

Names can be in Latin or Cyrillic script. Common Russian names are written the way the interface language needs, in Russian also in the right grammatical case; use the nominative (`Anna` or `Анна`). Other names are shown as they are.

**Rotating a token.** Generate a new one, pass `USER_A_TOKEN=…` (or `USER_B_TOKEN`) to `fly secrets import -a "$APP"` and enter it in the userscript's panel and in the plugin's settings. The old one stops working as soon as the machine restarts; the data is kept.

**Database migrations.** On its first start a new version puts a copy next to the database: `/data/library.db.v0-….bak`. Migrations only add tables, so you can roll back to the old version without restoring anything.

**Backups.** Fly takes daily snapshots of the volume and keeps them for 5 days. An ordinary sync also restores a lost list.

```sh
fly volumes list -a "$APP"
fly volumes snapshots create <volume-id>
fly volumes snapshots list <volume-id>
fly volumes create data -s 1 -r fra --snapshot-id <snapshot-id> -a "$APP"   # restore
```

**Moving to another organisation.** `fly apps move "$APP" --org <org>` keeps the volume, secrets and URL; downtime is up to a few minutes.

**Deleting.** `fly apps destroy "$APP"` permanently deletes the app and its data.

## Not verified

The plugin has been used in the Steam client on Windows with Millennium 3.9.0, not on Linux or with other versions.

The userscript in Safari on iOS; the layout was only checked in Chromium emulating an iPhone:

- installing and running it in Userscripts itself, including `GM.*` and access to `fly.dev`;
- the 304 response and reading the `ETag` header through `GM.xmlHttpRequest`;
- GOG's cookies when requesting your own library;
- the panel together with the on-screen keyboard and the display notch.

The wishlist is only available when signed in, so it was checked on recreated markup with GOG's real styles.
