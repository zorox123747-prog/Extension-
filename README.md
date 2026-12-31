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

Most providers use Android’s background browser to load the selected page. The app handles playback. Sites receive ordinary web requests including your IP address. The scripts do not forward cookie or authorization headers to the native player. Only use content you are authorized to access.

## Checking a source

Yggdrasil 1.12.7 can show **Working** after an empty response. To verify playback, open a title you can access, pick the provider by name in the source list and check that video plays and seeking works. A different provider starting automatically does not confirm the selected one.

### Version 0.3.6

LatestMovies recognizes Mace and Fennel alongside Juniper, Blend 1 and Oregano. A slow mirror keeps its place while the next check starts. Checks stop on access restrictions. A server name on the site alone does not qualify it for playback.

7Reels and BingeFlix now allow more time for the server menu to appear after the page finishes loading. They can still start immediately when the matching player appears. When testing several plugins, enable one browser-based provider at a time. Android queues their browser requests, and two providers can return the same underlying stream.

Live checks with *The Kid* (1921) returned a 480p playlist from both 7Reels → VidLink and BingeFlix → Server 7. The Kotlin parser accepted both results and FFmpeg decoded seven consecutive video frames from each. Both used VidLink. These were short desktop checks. Full playback on Android remains unverified.

A second film listed five LatestMovies choices. The parser recognized all five when tested with generated media. Live playback of that film remains unverified. VidLink reported that the title was unavailable, and a separate live Blend 1 check returned HTTP 403.

### Version 0.3.5

LatestMovies now uses the same Android client identifier for direct lookup, stream checks and playback. When an HLS quality fails, in-band captions no longer send the player back to the broken quality. The player keeps the master playlist for external audio and subtitles. The 7Reels and BingeFlix alternate players can now handle unencrypted fragmented MP4 playlists with same-origin initialization and media segments.

Local movie and episode tests for all three providers used generated video, QuickJS, Yggdrasil’s stream parser and FFmpeg over HTTP. Each test switched away from a failed quality and decoded both segments. Live Juniper playback remains unverified after an HTTP 403 from the host.

### Version 0.3.4

LatestMovies checks the declared initialization and media ranges for HLS playlists that share a single file. It rejects wrong offsets, truncated ranges, and startup responses the player cannot read. The check uses the same segment URLs as playback and leaves the player's requests free of probe headers.

A generated fragmented MP4 playlist played over HTTP across both segments, and Yggdrasil identified the plugin result as HLS for movies and episodes. The live LatestMovies host returned HTTP 403 from the test environment.

### Version 0.3.3

LatestMovies keeps checking its listed servers after the first one succeeds. Juniper, Blend 1 and Oregano appear together when they pass validation. Checks run within a shared time limit and keep the choices already found if another server stalls or refuses access.

Movie and episode tests confirmed that Yggdrasil recognizes all three options as separate HLS sources. The live provider returned HTTP 403 from the test environment, so live availability of Blend 1 and Oregano remains unverified.

### Version 0.3.2

LatestMovies recognizes the Blend 1 and Oregano playlists listed by the title page, including links without a file extension. It checks the listed choices in order and stops on a successful result or an access restriction. Both new options require a readable startup segment.

7Reels and BingeFlix can offer a **Fixed** quality for HLS streams that contain the video and audio together. If the lower quality fails or there is too little time to check it, the plugin keeps the verified rendition. Streams with separate audio or subtitle tracks keep their master playlist.

The new LatestMovies entries were matched against live page metadata and tested with local video. The live 7Reels episode check returned no playlist. Availability depends on the title and provider.

### Version 0.3.1

7Reels and BingeFlix now recognize MPEG-DASH episode manifests alongside HLS. The plugins check for video tracks, reject protected and empty manifests, and tell Android which player format to use. BingeFlix also recognizes the server menu when an enabled button contains a hidden decorative icon.

Both providers passed local movie and episode tests with a generated DASH clip and Yggdrasil’s Kotlin stream parser. The live episode server returned HTTP 403 during a header check. Live episode playback remains unverified.

### Version 0.3.0

7Reels and BingeFlix can use the VidLink player offered on the matching title page. The plugin checks the movie or episode ID, the playlist and the first three transport packets before returning an eligible stream. Probe ranges stay out of playback requests. 1Waves checks its visible Direct list for a matching film. LatestMovies can keep a verified quality when another rendition fails.

On a desktop test with the Android QuickJS bindings, Chromium and the Kotlin stream parser, 7Reels returned a 480p HLS stream for *The Kid* (1921). FFmpeg decoded four consecutive live video frames. Sustained playback and playback on an Android phone remain unverified. Live episode checks returned no usable stream. BingeFlix timed out during the full check, although its secondary player worked in isolation.

Run `node build.mjs` followed by `node --test tests/*.mjs`. If FFmpeg is installed, the tests also generate and decode a silent two-second HLS fixture locally. The suite does not contact live providers.

### Version 0.2.8

All ten plugins identify HLS streams explicitly using the [Euthopiar provider](https://github.com/TheARCreactorGUY/Plugins/blob/main/providers/bingr.js) fields. The adaptive flag is set only for a master playlist. As in [TJ-Plugins’ CineJoy](https://github.com/TanveerForge/TJ-Plugins/blob/main/CineJoy/plugin.js), the plugin checks candidates before listing them. A denied playlist stays out of the results.

LatestMovies keeps the adaptive stream and checks one lower-bandwidth option for **Juniper Fixed**. It prefers H.264 at up to 720p. If the extra check fails or takes longer than 1.1 seconds, the previous checked rendition stays available. Separate audio or subtitle groups still require the adaptive stream.

In a local HTTP test the first 1080p segment loaded but the second was unavailable. Version 0.2.7 still selected the 1080p playlist for fixed playback. Version 0.2.8 selected the 480p playlist and decoded all 72 frames in both movie and TV tests. Live playback remains unverified.

### Version 0.2.7

LatestMovies now tests the start of the first same-host video segment, plus the initialization file when present. It requests up to 1 KiB per file. Servers can ignore the range request. The plugin skips probes of separate CDNs and shared byte-range files. Denied access or rate limits stop new probes on that host.

When a playlist opens but the first chunk is missing or stalls, the plugin tries another available quality. If **Juniper Fixed** appears, it opens a checked rendition directly so the player can avoid switching qualities. This option only appears when the video can be played independently of separate tracks. A successful probe does not guarantee an entire movie is available.

In a local HTTP test, the 1080p playlist returned 200 and its first chunk returned 410. The movie and TV cases both selected 480p and decoded 72 frames. A live check for *Sherlock Jr.* (1924) reached the film page but the playlist request returned HTTP 403 in the test environment. Live playback remains unverified.

### Version 0.2.6

LatestMovies recognizes both player list formats seen during testing. The new format includes the content type and caption list. The plugin checks the type and keeps recognized WebVTT tracks.

All ten plugins check up to three same-host HLS renditions before returning a master playlist. A broken video playlist can fall back to a working quality. Streams that rely on separate audio or captions keep the master playlist. Access denials and rate limits stop checks for that host.

A second live check with *The General* (1926) returned no verified streams from the ten providers. The updated LatestMovies parser identified its playlist, but the host returned HTTP 403. Offline checks passed for all ten movie routes and six supported TV routes. Each recovered from a missing 1080p playlist and decoded 72 frames of a local 480p test clip. These checks do not verify live playback on Android.

### Version 0.2.5

LatestMovies reads the public movie or episode document directly when it includes a player list. This avoids waiting behind other browser-based lookups. A normal page that needs JavaScript can still use the background browser. Redirects, denied requests and empty lists stop the lookup. Video access still depends on the provider.

### Version 0.2.4

LatestMovies checks up to three same-origin HLS video playlists from a Juniper master. When a rendition is missing, it can select another available quality with its own audio. It keeps the master for separate audio or subtitle tracks and stops on access denials and rate limits. A quality listing alone does not prove a stream is playable.

Koddo waits for the matching movie row before checking the year. ApexMovies accepts relative links, and CineWave rejects ambiguous play buttons. 1Waves can follow a corrected title slug for the same type and ID. The TV routes recognize equivalent episode query names and reject conflicting episode numbers. Aether and CineJoy discard media from recognized verification or service error pages.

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

All ten scripts passed local Yggdrasil core import checks. Offline QuickJS and Chromium tests used a local HLS clip with a missing 1080p rendition. The movie and TV cases selected the working 480p playlist, which decoded to 72 frames in FFmpeg. A mismatched episode was rejected. The Android device player has not been tested.

Live tests used isolated desktop Chromium with QuickJS. No source provided a confirmed playable video for *The Kid* (1921).

| Provider | Observed during live checks |
| --- | --- |
| LatestMovies | The page listed Juniper at 1080p. The playlist request returned HTTP 403 before decoding. |
| ApexMovies | The right film opened. The embedded player supplied no usable media. |
| Koddo | The search returned 24 matches and the correct film opened. The player remained on source loading. |
| CineWave | The selected film's player returned HTTP 403. |
| CineJoy | Site resources returned HTTP 503 and the page reloaded. |
| Aether | The site requested human verification. |
| 1Waves | The movie page timed out. |
| 7Reels | The player loaded without a video URL. A previous test also reported a frame sandbox error. |
| BingeFlix | The player opened without a usable media response. |
| SweetFox | A verification frame appeared while the player was fetching media. |

These tests blocked downloads, non-read requests and some third-party resources. Results may differ on a phone. Never treat a failed test as confirmation that a site is permanently down.

### Version 0.1.1

SweetFox now uses its in-app player route. The adapters check the episode query after redirects, accept typed media without a file extension, validate playlists, and retry a rejected HEAD method with a small byte-range request. Authentication failures and rate limits do not trigger that retry. [TJ-Plugins](https://github.com/TanveerForge/TJ-Plugins) inspired the link validation approach. This repository targets QuickJS and does not require SkyStream.

## Development

Edit the routes in `build.mjs` and the shared checks in `src/`. Use Node 22 or later. Run `node build.mjs` and `node --test tests/providers.test.mjs`. Commit the generated manifest and scripts alongside changes to the inputs. Tests run offline.
