# MD Duck website assets

## Desktop 0.2.0 captures (2026-12-17)

The Chinese and English pages use the same public sample articles in separate temporary profiles. For the window, space, inquiry and video captures, local Electron ran the unmodified Mac 0.2.0 main process, preload and renderer from the packaged `app.asar` (SHA-256 `b0c3435925029cd3ba26d21cd177703c5d9275e34fa5cff33b43bf54e8880ea6`). Each image comes from `webContents.capturePage()`. The recordings show the reader on Mac. The Windows instructions describe the corresponding shortcuts and file operations.

- `public/images/spaces/window-main*.webp` (1180 × 820) and `window-reference*.webp` (900 × 820) show two real windows attached to one space. The homepage places their independent captures side by side. The first shows the inquiry and its translation. The second opens “State size and quantity” in a new window with the sidebar collapsed. Its reading language follows the tutorial language.
- `public/images/spaces/{reading,overview,switcher,codex-task,ai-handoff}*.webp` (1440 × 960) show the reader, top-left space menu, space management and AI instructions. The Codex panel contains an unsubmitted revision request. Visible paths refer only to temporary demo folders. The capture used no private library, no review data from existing spaces and no AI generation or publishing tasks.
- `public/examples/md-duck-spaces.zip` now includes the three illustrated inquiry references from the workflow library in `Bilingual Review`. The article, translation and local image stay together in each folder. The archive has 24 files.
- `public/images/workflow/{pairing-before,selection,read-after,change-review,compare-translation,reviewed}-v02*.jpg` (1440 × 940) show the pairing check, selection, saved revision, comparison in each language and cleared flag. The capture script copied the public after-snapshot to the two practice Markdown files and waited for the file watcher. Both versions passed the app’s eight-pair check.
- The eight `public/images/workflow/{flat-library,series-library,article-assets,archive-library}-v02*.jpg` images (1440 × 940) use the unmodified Mac arm64 0.2.0 release candidate archive (SHA-256 `43ba1abe1ec3feb6886d6bc37b56059510f3e4e66355e5f955428b75107e1301`). Each language uses an isolated copy of the public `md-duck-workflow` sample, with localized folder names and local `assets` images. The archive operation ran in the reader. No AI or network requests were needed.
- `scripts/build-workflow-video.py` creates the 108-second walkthroughs, localized posters, transcripts and WebVTT captions from the new 0.2.0 captures. Each film arranges 12 screenshots in nine-second scenes. The walkthrough opens a reference in a second window, checks alignment, selects a sentence, shows two AI handoff options and compares both saved edits before marking them viewed. Publishing is an optional handoff. No CMS was connected.

Both space recordings start in the overview, open Series Guides and use the top-left menu to switch to Everyday Drafts and Bilingual Review. Both save-and-review recordings use a separate copy of `md-duck-starter`. A script saves a prepared edit to the bakery paragraph and its translation. The reader detects both changes. The recording opens the change count, steps through both comparisons and marks the update as viewed. The ten-minute walk is fictional. Each language has a matching poster in `public/images/onboarding/`, five caption cues in WebVTT, a plain-text transcript and a caption band below the captured application.

| File in `public/` | Encoded duration | Captured frames or scenes | Dimensions | SHA-256 |
| --- | ---: | ---: | --- | --- |
| `images/spaces/space-switching.mp4` | 13.875 s | 194 | 1440 × 960 | `c008b321a0c7ce10476a59366a9e576e77eac166ab7076fe2650fd3e15bd443f` |
| `images/spaces/space-switching-en.mp4` | 13.542 s | 190 | 1440 × 960 | `235e9d5f1190016e79d018c5facaeb8d071e95b913fcbf970cf925985fd547a4` |
| `media/md-duck-save-review-zh.mp4` | 33.167 s | 408 | 1440 × 1000 | `9d523ffdecd6bc4c80a594ee743112fe08e2e5aeaf5ec690c0794c8bc6168603` |
| `media/md-duck-save-review-en.mp4` | 33.500 s | 406 | 1440 × 1000 | `cde5c83e9256ccb8000787182a1bc909f93e6407e924a7de25ffe0144d5afff4` |
| `media/md-duck-workflow-zh.mp4` | 108 s | 12 scenes | 1920 × 1080 | `e65ff2493989e070988e4fe80502b8b77aecbe014205f97dd10572211fd9c35a` |
| `media/md-duck-workflow-en.mp4` | 108 s | 12 scenes | 1920 × 1080 | `a075154f665bb17636f7d5169bfd87a7271edd5a3ceaf25e69746d0a95f9e183` |

All six H.264 files are silent, encoded at 24 fps, fully decoded and visually sampled. The 14 WebP files match the captured RGB pixels exactly. Local evidence is in `../verification/mdduck-web-v020/` under `verified.json`, `save-qa.json`, `workflow-qa.json` and the per-capture reports. The website serves the finished assets without running Electron.

---

## Historical asset records

The dated sections below document earlier versions of these URLs. For the current captures and video hashes, see the December 17 section above.

### Original screenshots (retained)

These historical files come from the installed `0.1.0-beta.2` app review on 2026-10-04. They remain available at their original URLs. The earlier review used an independent empty profile, the built-in Christmas Ribbon example, a Chinese interface and dark appearance. No AI service was connected. Conditions and limits are recorded in `../product-review-20261004/notes.md`.

- `public/images/reading.jpg`: 1320 × 860, copied from `../product-review-20261004/screenshots/02-bilingual.jpg`. Shows the actual side-by-side reading view and article list.
- `public/images/notes.jpg`: 1320 × 860, copied from `../product-review-20261004/screenshots/04-annotation.jpg`. Shows a saved sample comment and its quoted text in the actual notes panel.

Both website files are byte-for-byte copies of those captures. Their SHA-256 values are:

```text
reading.jpg  f0d90068d1bcd39c5df21700776c577a13ed7278eb75b579812d991e69dd57e9
notes.jpg    1c3cd54fd9f1a3407e8597bee477d1680bd971270aecbfa6ce03294e1adc96b3
```

The screenshots retain the macOS capture indicator visible at the top left. It belongs to the capture environment. These images show reading and annotation behavior; they do not demonstrate a successful AI request or speech playback, and do not establish public-release readiness. Both languages use the same screenshots and link to the full image.

### Brand and downloadable sample

- `public/images/duck.png` is the existing project brand asset from `../assets/logo-mark.png`.
- `public/examples/a-slower-morning.zip` contains only `article.md` and `article.zh.md`, an original English essay and its Chinese translation. This older two-file sample remains available at its original URL. The recommended first-read package is now `md-duck-starter.zip`; current product-inquiry captures and onboarding recordings are described in the dated sections below.
- Screenshot harnesses, temporary profiles and `.review/` records are not included in the downloadable sample or site assets.

### Earlier captures

`public/images/reading.png` and `public/images/notes.png` are earlier 1280 × 800 light-appearance captures made on 2026-09-28. They remain in the source tree but are no longer selected by the homepage or guide.

Those earlier images were native `webContents.capturePage()` output from a temporary harness running the compiled app with an independent profile. They showed the original morning essay, while the later October 4 captures used the Christmas Ribbon example. The harness did not alter the app's DOM or styles. It cancelled renderer HTTP/HTTPS requests and stopped the speech child process; the captures were not AI or speech acceptance evidence.

### Editorial website design (2026-10-26)

The selected website direction uses warm paper, serif headings and red proof marks. The existing logo and the original, unmodified application screenshots remain the product imagery.

- `public/images/editorial/decoration.png`: original transparent red botanical line illustration, created with the built-in ImageGen tool from the selected visual direction.
- `public/images/editorial/underline.png`: original transparent red proof underline, generated independently with ImageGen.
- `public/images/editorial/proof-arrow.png`: original transparent red annotation arrow, generated independently with ImageGen.

The proof marks are website decorations, not evidence that the pictured application supports handwritten annotations. Website text explains the actual selection and comment workflow.

Headings use a self-hosted, public-copy subset of [Noto Serif SC](https://fonts.google.com/noto/specimen/Noto+Serif+SC), distributed under SIL OFL 1.1. The license and source attribution are in `public/fonts/OFL.txt` and `public/fonts/README.txt`. `scripts/prepare-editorial-font.py` can refresh the subset when public site copy changes; regular builds and page visits do not contact a font service.

`public/examples/md-duck-starter.zip` is the current two-article practice library. Both languages share its article pairs, local illustration assets, instructions and GPL license. Its deterministic build is `scripts/build-starter.mjs`.

### Original practical workflow captures (2026-10-26; superseded)

The original workflow used seven 1440 × 940 JPEG captures in `public/images/workflow/`: `read-before`, `selection`, `read-after`, `flat-library`, `series-library`, `article-assets`, and `archive-library`. The November 24 refresh replaces these paths with beta.10 captures; this paragraph records the earlier provenance.

These are genuine `webContents.capturePage()` images of the installed `0.1.0-beta.6` application's unmodified main entry, preload and renderer, hosted by local Electron with an independent profile and fictional example library. The installed archive SHA-256 was `6f2982a36146b3cfb088372759e94c66c2f81857e27762e012f8728968f3480e`. No personal library, AI key, external AI request, speech session or CMS was used. PNG originals and capture reports live in `../verification/workflow-demo-20261026/`. The selection used real Chromium mouse events; the revised view followed an actual file write and watcher refresh. Both versions passed the application's 8 / 8 structure check. Archive verification confirmed unchanged source, translation and image hashes and a preserved saved comment.

The screenshots were captured on Mac. Windows instructions cover the shared file workflow and relevant shortcuts, and do not claim Windows screen capture evidence. The folder examples are manually prepared, not automatically categorized by MD Duck. Original local SVG illustrations are reused from the project's starter library.

The original `public/media/md-duck-workflow-{zh,en}.mp4` files were 90-second, 1920 × 1080 captioned, silent walkthroughs assembled from those captures. They were explicitly labeled as arranged screenshot demonstrations, not continuous recordings. The November 24 refresh replaces both videos and their `.txt` transcripts and `.vtt` captions. The manual production script remains `scripts/build-workflow-video.py` (Pillow and ffmpeg); ordinary website builds simply serve the committed media.

`public/examples/md-duck-workflow.zip` is the matching practical library: loose drafts, two categorized series with local images, and a before/after revision case. Open the extracted `library/` in the reader; reference snapshots and instructions stay outside it. It includes bilingual instructions, prompts and a GPL license, without app profiles or hidden review data. `scripts/build-starter.mjs md-duck-workflow` creates the deterministic archive.

### Article spaces captures (2026-11-19; superseded by November 24 assets)

`public/images/spaces/` contains genuine 1440 × 960 Mac captures of the installed `0.1.0-beta.10` application, using an isolated profile and public demo folders under `/Users/Shared/MD Duck Public Demo`. The user's private articles, settings and reading positions were not used. `reading`, `switcher`, `overview`, `codex-task` and `ai-handoff` have PNG originals and WebP display copies. The capture data selects WebP images with translated alt text and captions. The homepage crops the empty lower portion of the overview with CSS; its link opens the complete image.

The demo drafts and the three-step writing-workflow SVG are original examples. The Christmas Ribbon article and bow imagery come from the repository's existing `examples/christmas-ribbon` sample. `codex-task` shows only a typed request awaiting submission: no Codex task was started, and no success state is simulated. `ai-handoff` shows an actual local demo space link; readers must copy their own computer's instructions instead of reusing that identity or path.

`space-switching.mp4` is a 7.87-second, 1440 × 960, 30 fps silent recording of real space switching and space management, captured from 182 actual frames. Playback is user initiated, with no autoplay or eager video download. Adjacent text describes the actions. Capture evidence is in `../release/validation/website-spaces-demo/run-IGOYlq/result.json`.

These assets were captured on Mac before beta.10 publication. They do not establish Windows desktop acceptance or installer release readiness. Current download availability follows the separately verified release metadata.

`public/examples/md-duck-spaces.zip` contains those three independent demo folders, nine Markdown originals/translations, two local images and one bilingual README (12 files total). Add the three child folders separately; the README explains both beta.10 spaces and opening one folder at a time in older beta.7. The archive contains no fixed space identity, machine-specific path, hidden review data, profile or API configuration.

### Bilingual workflow refresh (2026-11-24, historical)

The homepage, guide, social preview and films now use fresh captures of the installed `0.1.0-beta.10` application. Its unmodified ASAR SHA-256 is `cafdd9f1664cbaaf34c990a6550ed8df23b90ab4ac9fd5e2c1c276a1b4fc17af`. Local Electron hosted that main entry and renderer with isolated profiles and synthetic demo folders. The captures did not read the user's article library, change their settings or run an AI task. The harness recorded zero external network attempts.

- `public/images/workflow/` contains ten 1440 × 940 captures per language: `read-before`, `selection`, `read-after`, `change-review`, `notes`, `reviewed`, `flat-library`, `series-library`, `article-assets` and `archive-library`. English-interface files use the `-en.jpg` suffix. The `reviewed` image follows an actual **Mark as viewed** action and shows the update marker cleared.
- `public/images/spaces/` contains five 1440 × 960 captures per language (`overview`, `switcher`, `reading`, `ai-handoff`, `codex-task`), each with a PNG original and WebP display copy. English-interface files use `-en`. Visible temporary paths refer only to the isolated demo folders; readers copy instructions generated by their own app.
- `space-switching.mp4` (10.85 seconds) and `space-switching-en.mp4` (11.05 seconds) are silent recordings of real space-management and switching interactions. They enter Series Guides from the overview, then switch to Daily Drafts and Bilingual Review from the top-right menu.
- The Chinese and English `public/media/md-duck-workflow-*.mp4` files are each 108 seconds, 1920 × 1080, H.264 and silent. Twelve scenes use genuine screenshots with instructional text outside the application capture. Localized posters, `.vtt` captions and full `.txt` transcripts accompany them. Both films and both switching recordings passed full decoding; all 24 film scenes were visually checked for clipping.

The demonstration actually saved revised source and translation files, observed the reader update, compared them with the previous baseline, saved a note and explicitly marked the revision as viewed. Original and revised samples passed the app's 8 / 8 structural pairing check. The separate archive exercise preserved source, translation, image and annotation hashes. The Codex panel contains a prepared request only: no task was submitted and no running/success state was fabricated. Publication remains a clearly labeled external handoff example, with no real backend connection.

Capture reports and raw originals are in `../verification/website-media-20261124/`; `assets-manifest.json`, `media-validation.json` and `film-build.json` record final assets, decoding and production metadata. Normal builds do not require the capture harness, Electron, Pillow or ffmpeg.

The November 24 three-space ZIP had 15 files, including the inquiry original and translation under `Bilingual Review/01-clearer-product-inquiry/` and the GPL license. Its source is tracked under `public/examples/md-duck-spaces/` and `scripts/build-starter.mjs md-duck-spaces` rebuilds it deterministically.

### First-read and save/review recordings (2026-11-30, superseded)

The default beginner path is `#first-read`, using `public/examples/md-duck-starter.zip`: extract it, open `md-duck-starter`, then read the first article and save a note. The `#save-markdown` tutorial separately explains editing the existing file on Mac and Windows. The older workflow and spaces ZIPs remain advanced exercises with their own folder instructions. No existing public asset URLs are removed.

Two new approximately 33-second silent recordings show the actual installed Mac beta.10 reader with an isolated demo profile and practice article. A demo script writes a prepared revision to the real article files; the recording then shows the application's update notification, actual before/after comparison and **Mark as viewed** interaction. The “ten-minute walk” is supplied fictional practice information. The image is a continuous reader capture with a caption band outside the app, not a sequence of substituted UI screenshots.

| File | Duration | Frames | Dimensions | SHA-256 |
| --- | ---: | ---: | --- | --- |
| `public/media/md-duck-save-review-zh.mp4` | 32.575 s | 402 | 1440 × 1000 | `adceeb596d7ca5f2e7b6a503cd370b1b6114ebb68641fc8bf11d8a43a8b19cda` |
| `public/media/md-duck-save-review-en.mp4` | 32.661 s | 403 | 1440 × 1000 | `29c14d8fc5a36cde5705257eafb1d0a8583a8e96aa9a82464046b47a1262ce85` |

Each video has a localized `.vtt` caption file, `.txt` transcript and `public/images/onboarding/save-review-{zh,en}.png` poster. Players use native controls, `preload="none"` and no autoplay. Regular builds serve the committed files and do not run the capture harness or video encoder. `../verification/website-save-review-20261130/manifest.json` records the raw-run reports, media dimensions, duration, frame count and hashes. Both runs recorded zero network attempts and zero AI calls, and left the installed application unchanged.

These clips show the reader reacting to a saved file. They do **not** show a text editor's save dialog, a running Codex/other AI task, Windows screen capture, installation or publication. The separate Mac/Windows text instructions must retain those boundaries. The longer 108-second screenshot walkthrough and the real space-switching clips remain available for their distinct purposes.

The shared `#contact` section uses the existing MD Duck brand and plain links configured in `src/data/community.ts`; no Telegram chat screenshots, account credentials or private user content are embedded as website assets.
