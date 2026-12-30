# Extension- · Yggdrasil providers

By 0kaarun

One direct public-domain film provider and ten experimental website providers for Yggdrasil. No media files, standalone player or APK are included.

## Install

Open **Settings → Plugins & Scrapers → Repositories**. Paste the URL below and choose **Install repository**.

```text
https://raw.githubusercontent.com/zorox123747-prog/Extension-/main/manifest.json
```

If already installed, choose **Sync saved repositories**. Under **Scrapers**, check that **Wikimedia Commons** is on. Reopen **Sherlock Jr. (1924)** or **Steamboat Bill, Jr. (1928)** and select **Wikimedia Commons → 480p**. This provider defaults to on when first added. The app preserves existing choices.

### Version 0.2.0

Wikimedia Commons looks up each movie by IMDb or TMDB ID on Wikidata. It checks the linked Commons file's public-domain status, running time, video type and support for seeking before returning direct links to the native player. It offers up to two resolutions. Availability depends on what those services publish and can change. It does not supply general commercial releases or TV episodes. Requests disclose the movie ID to Wikidata, the file name to Commons and your IP address to the services contacted.

### Experimental websites

The ten website providers default to off. Switch on one at a time under **Scrapers** to test. Android runs background page resolution serially, so enabling several sites can increase wait times.

| Supported requests | Providers |
| --- | --- |
| Movies and TV episodes | 1Waves, SweetFox, 7Reels, BingeFlix, CineJoy, LatestMovies |
| Movies | Aether, ApexMovies, CineWave, Koddo |

Each experimental website provider uses the host's background browser to load the selected page. The app handles playback. Sites receive ordinary web requests including your IP address. The scripts do not forward cookie or authorization headers to the native player. Only use content you are authorized to access.

## Checking a source

Yggdrasil 1.12.7 can show **Working** after an empty response. To verify playback, open a title you can access, pick the provider by name in the source list and check that video plays and seeking works. A different provider starting automatically does not confirm the selected one.

### Version 0.1.3

Yggdrasil can pass an IMDb ID through unchanged, especially when its TMDB mapping is unavailable. Title-based providers can now search by title and year without that conversion. When a provider needs the numeric ID or missing metadata, it requests a matching movie or series record from Cinemeta. That service receives the IMDb ID and network request. No extra request is needed for ordinary TMDB IDs.

### Version 0.1.2

The ID-only test call now resolves missing movie information for title-based providers through TMDB. Title matching handles year suffixes and prefixed TMDB identifiers. If Android reports no media requests, the plugin also checks an individual video element on the player page. The same validation applies to these links.

## Test status

The manifest and scripts passed local Yggdrasil core validation. The Commons provider returned two WebM sources each for The General, Sherlock Jr., Steamboat Bill, Jr., Safety Last! and The Kid using the app's QuickJS bindings and live services. The app's Kotlin runtime models accepted all ten streams. Desktop FFmpeg decoded 480p footage at the beginning and after a seek to 20 minutes for all five films. Rapid batch checks triggered rate limiting. These are spot checks, not full watch-throughs.

For the experimental websites, QuickJS checks used the app's bridge code with simulated browser responses and a local test video. The browser tests used isolated Chromium with QuickJS on a desktop. None of the ten sites yielded a verified native stream during this run. Android playback remains unverified. A page opening or a correct title match does not establish playback.

| Provider | Observed during live checks |
| --- | --- |
| SweetFox, Koddo, LatestMovies | The players encountered verification screens. |
| CineJoy, CineWave | Site resources returned 503 or the embedded player returned 403. |
| 1Waves | A timeout or a redirect away from the movie page. |
| ApexMovies, BingeFlix, 7Reels | Loaded player frames but no usable media response. |
| Aether | The player appeared without a verified stream before timeout. |

These tests blocked downloads, non-read requests and some third-party resources. Results may differ on a phone. Never treat a failed test as confirmation that a site is permanently down.

### Version 0.1.1

SweetFox now uses its in-app player route. The adapters check the episode query after redirects, accept typed media without a file extension, validate playlists, and retry a rejected HEAD method with a small byte-range request. Authentication failures and rate limits do not trigger that retry. [TJ-Plugins](https://github.com/TanveerForge/TJ-Plugins) inspired the link validation approach. This repository targets QuickJS and does not require SkyStream.

## Development

Edit the direct provider in `providers/commons.js`, the website routes in `build.mjs` and the shared checks in `src/`. Use Node 22 or later. Run `node build.mjs` and `node --test tests/*.test.mjs`. Commit the generated manifest and scripts alongside changes to the inputs. Tests run offline.
