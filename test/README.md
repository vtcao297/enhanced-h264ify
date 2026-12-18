# Tests

Unit tests for enhanced-h264ify. Plain Node.js, **no npm dependencies**
and no build step — only the built-in `fs`, `vm`, `path` and `assert`
modules are used.

## Running

From anywhere (paths resolve relative to this directory):

```
node test/test.js
```

Any recent Node.js works; the suite is developed and verified against
Node 22. It exits non-zero on failure, so it is CI-friendly.

## What is covered

The suite executes the extension's **real source files**
(`src/content_script.js`, `src/inject/inject_codec_check.js`,
`src/inject/inject_ln.js`) inside a `vm` sandbox with minimal DOM
stubs, and asserts on observable behavior:

- **Settings plumbing** — options are awaited from `chrome.storage.local`
  and encoded as query parameters on the injected scripts' own URLs;
  the 100 ms storage-timeout fallback, boolean coercion of corrupted
  storage values, injection timing (`document_start` vs. document
  complete), and script-node removal after load.
- **Codec blocking** — parsing of the MIME `codecs=` parameter
  (quoted and unquoted, multi-codec strings), per-setting prefix
  blocking, the 60 fps rule, and the no-false-block regression
  (substrings outside the `codecs` parameter must not trigger blocks).
- **HDR detection** — fixtures are real YouTube codec strings sampled
  via yt-dlp in December 2026 from HDR10 / Dolby Vision and SDR
  videos: the 10-bit depth field and PQ/HLG transfer-function signals,
  fail-open behavior for tokens too short to carry those fields, and
  VP8 never being treated as HDR.
- **Inert without the marker** — loading the inject scripts directly
  (without the `eh264ify=1` URL parameter, as a hostile page could via
  `web_accessible_resources`) must not patch `canPlayType`,
  `MediaSource.isTypeSupported` or
  `navigator.mediaCapabilities.decodingInfo`, or observe anything.
- **Media Capabilities gating** — `decodingInfo()` configurations carry
  the codec in `video.contentType` / `audio.contentType`; blocked
  configurations must resolve `{supported: false, smooth: false,
  powerEfficient: false}` without reaching the original function, while
  allowed ones delegate to it.
- **Loudness-normalization observer** — volume applied from
  `aria-valuenow` mutations, plus its null guards (missing video
  element, removed attribute, off/missing settings).

## Notes

- The HDR fixture strings in `test.js` are literal samples of what
  YouTube actually serves in its DASH manifests. If YouTube ever
  changes its codec-string layout, update the fixtures and
  `tokenIsHdr()` in `src/inject/inject_codec_check.js` together.
- These tests verify logic in isolation; they do not need Firefox or a
  display. For end-to-end behavior, load the extension with
  `web-ext run` and check a real YouTube page.