# Extension- · Yggdrasil providers

By 0kaarun

Ten experimental QuickJS providers for Yggdrasil. All start disabled. No media files, standalone player or APK are included.

## Install

Open **Settings → Plugins & Scrapers → Repositories**. Paste the URL below and choose **Install repository**.

```text
https://raw.githubusercontent.com/zorox123747-prog/Extension-/main/manifest.json
```

Enable one provider at a time in **Scrapers**. Android runs background page resolution serially, so enabling several sites can increase wait times. Keep the sources you already use enabled until you have tested playback.

| Supported requests | Providers |
| --- | --- |
| Movies and TV episodes | 1Waves, SweetFox, 7Reels, BingeFlix, CineJoy, LatestMovies |
| Movies | Aether, ApexMovies, CineWave, Koddo |

Each provider uses the host's background browser to load the selected page. The app handles playback. Sites receive ordinary web requests including your IP address. The scripts do not forward cookie or authorization headers to the native player. Only use content you are authorized to access.

## Test status

The manifest and scripts passed local Yggdrasil core validation. QuickJS checks used the app's bridge code with simulated browser responses and a local test video. Live, end-to-end Android playback is unverified for all ten sites. Catalog access alone does not confirm playback. A login, a challenge, a site change or an unsupported media response can leave results empty.

## Development

Edit the routes in `build.mjs` and the shared checks in `src/`. Use Node 22 or later. Run `node build.mjs` and `node --test tests/providers.test.mjs`. Commit the generated manifest and scripts alongside changes to the inputs. Tests run offline.
