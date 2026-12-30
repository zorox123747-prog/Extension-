# Extension- · Yggdrasil providers

By 0kaarun

Ten experimental QuickJS providers for Yggdrasil. All start disabled. No media files, standalone player or APK are included.

## Install

Open **Settings → Plugins & Scrapers → Repositories**. Paste the URL below and choose **Install repository**.

```text
https://raw.githubusercontent.com/zorox123747-prog/Extension-/main/manifest.json
```

**Switch on one provider under Scrapers.** All switches start off, and updates keep your existing choices. With every switch off, the app skips this entire repository. Reopen the title after switching on a provider. Android runs background page resolution serially, so enabling several sites can increase wait times. Keep the sources you already use enabled until you have tested playback.

| Supported requests | Providers |
| --- | --- |
| Movies and TV episodes | 1Waves, SweetFox, 7Reels, BingeFlix, CineJoy, LatestMovies |
| Movies | Aether, ApexMovies, CineWave, Koddo |

Each provider uses the host's background browser to load the selected page. The app handles playback. Sites receive ordinary web requests including your IP address. The scripts do not forward cookie or authorization headers to the native player. Only use content you are authorized to access.

## Checking a source

Yggdrasil 1.12.7 can show **Working** after an empty response. To verify playback, open a title you can access, pick the provider by name in the source list and check that video plays and seeking works. A different provider starting automatically does not confirm the selected one.

### Version 0.2.3

LatestMovies now opens its own Flux player with the requested movie ID or episode coordinates. It checks the final address, reads the public Juniper playlist entries and validates the HLS response before returning a source. This follows the [NiakVIO player format](https://github.com/niakw/NiakVIO/blob/d7c5ce34951b69c4229e06d5e31dc7c3560cabbe/scripts/provider_patches/latestmovies_runtime_v1.py). The player can list a link that the video server later refuses.

Across all ten providers, up to three more links get a chance when the first three fail or stall. The plugin limits its wait for each group and skips additional checks on any host that has already returned an authentication error, an access denial or a rate limit within that lookup. In-flight requests may still finish.

Choose **Repositories → Sync saved repositories** and then **Scrapers → LatestMovies** to enable it. Sync preserves your existing switches.

### Version 0.2.2

This release includes only the ten providers above. Choose **Sync saved repositories** to update their scripts. Sync leaves old installations in place. If you installed the extra provider from 0.2.0, open **Scrapers** and uninstall that entry individually.

The scripts now check the selected video on a single-player page even when a stale network request arrived first. After the first link passes validation, they allow 120 ms for additional qualities before returning. That interval starts after a successful check. It does not limit the time the website takes to load. The scripts also recognize typed catalog IDs, validate text-based HLS playlists and follow one media redirect on the same HTTPS origin. Site verification, sign-in requirements and outages still affect availability.

### Version 0.1.3

Yggdrasil can pass an IMDb ID through unchanged, especially when its TMDB mapping is unavailable. Title-based providers can now search by title and year without that conversion. When a provider needs the numeric ID or missing metadata, it requests a matching movie or series record from Cinemeta. That service receives the IMDb ID and network request. No extra request is needed for ordinary TMDB IDs.

### Version 0.1.2

The ID-only test call now resolves missing movie information for title-based providers through TMDB. Title matching handles year suffixes and prefixed TMDB identifiers. If Android reports no media requests, the plugin also checks an individual video element on the player page. The same validation applies to these links.

## Test status

The manifest and scripts passed local Yggdrasil core validation. QuickJS checks used the app's bridge code with simulated browser responses and a local test video. The offline LatestMovies test used an HLS fixture for both movies and episodes. It also rejected a mismatched episode. The live browser tests used isolated Chromium with QuickJS on a desktop. None of the ten sites yielded a verified native stream during this run. Android playback remains unverified. A page opening or a correct title match does not establish playback.

| Provider | Observed during live checks |
| --- | --- |
| LatestMovies | The Flux player listed Juniper for Sherlock Jr. The HLS request returned HTTP 403. |
| SweetFox, Koddo | The players encountered verification screens. |
| CineJoy, CineWave | Site resources returned 503 or the embedded player returned 403. |
| 1Waves | A timeout or a redirect away from the movie page. |
| ApexMovies, BingeFlix | Loaded player frames but no usable media response. |
| 7Reels | The embedded player reported that its frame could not run in the site's sandbox. |
| Aether | The player appeared without a verified stream before timeout. |

These tests blocked downloads, non-read requests and some third-party resources. Results may differ on a phone. Never treat a failed test as confirmation that a site is permanently down.

### Version 0.1.1

SweetFox now uses its in-app player route. The adapters check the episode query after redirects, accept typed media without a file extension, validate playlists, and retry a rejected HEAD method with a small byte-range request. Authentication failures and rate limits do not trigger that retry. [TJ-Plugins](https://github.com/TanveerForge/TJ-Plugins) inspired the link validation approach. This repository targets QuickJS and does not require SkyStream.

## Development

Edit the routes in `build.mjs` and the shared checks in `src/`. Use Node 22 or later. Run `node build.mjs` and `node --test tests/providers.test.mjs`. Commit the generated manifest and scripts alongside changes to the inputs. Tests run offline.
