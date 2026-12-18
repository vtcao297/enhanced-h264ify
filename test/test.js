'use strict';
// Unit tests for enhanced-h264ify.
// Runs the extension's scripts in a vm sandbox with minimal DOM stubs.
// No npm dependencies - run with any recent Node.js:  node test/test.js

const fs = require('fs');
const vm = require('vm');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(ROOT + '/' + p, 'utf8');

let passed = 0;
let failed = 0;
function ok(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ok   -', name);
  } catch (e) {
    failed++;
    console.error('  FAIL -', name, '\n        ', e.message);
    process.exitCode = 1;
  }
}

const PARAMS_ALL_OFF =
  'eh264ify=1&block_60fps=0&block_h264=0&block_vp8=0&block_vp9=0&block_av1=0&block_opus=0&block_mp4a=0&disable_LN=0';

// ---------------------------------------------------------------------------
// inject_codec_check.js
// ---------------------------------------------------------------------------
console.log('inject_codec_check.js');

function runCodecCheck(query) {
  function FakeMediaElement() {}
  FakeMediaElement.prototype.canPlayType = function () { return 'probably'; };
  const videoElem = new FakeMediaElement();

  function FakeMediaSource() {}
  FakeMediaSource.isTypeSupported = function () { return 'maybe'; };

  const mediaCapCalls = [];
  const fakeMediaCapabilities = {
    decodingInfo: function (config) {
      mediaCapCalls.push(config);
      return Promise.resolve({ supported: true, smooth: true, powerEfficient: true });
    },
  };

  const sandbox = {
    URL,
    document: {
      currentScript: {
        src: 'moz-extension://abc/src/inject/inject_codec_check.js' +
          (query ? '?' + query : ''),
      },
      createElement: () => videoElem,
    },
    window: { MediaSource: FakeMediaSource },
    navigator: { mediaCapabilities: fakeMediaCapabilities },
  };
  vm.createContext(sandbox);
  vm.runInContext(read('src/inject/inject_codec_check.js'), sandbox);
  return { videoElem, FakeMediaSource, fakeMediaCapabilities, mediaCapCalls };
}

{
  const q = 'eh264ify=1&block_60fps=1&block_h264=0&block_vp8=0&block_vp9=1&block_av1=1&block_opus=0&block_mp4a=0&disable_LN=0';
  const { videoElem, FakeMediaSource } = runCodecCheck(q);

  ok('blocks VP9 (quoted codecs param)', () =>
    assert.strictEqual(videoElem.canPlayType('video/webm; codecs="vp09.00.10.08"'), ''));
  ok('blocks VP9 (unquoted, short form)', () =>
    assert.strictEqual(videoElem.canPlayType('video/webm;codecs=vp9'), ''));
  ok('blocks AV1', () =>
    assert.strictEqual(videoElem.canPlayType('video/mp4; codecs="av01.0.05M.08"'), ''));
  ok('allows H264 when not blocked', () =>
    assert.strictEqual(videoElem.canPlayType('video/mp4; codecs="avc1.42E01E"'), 'probably'));
  ok('allows VP8 when not blocked', () =>
    assert.strictEqual(videoElem.canPlayType('video/webm; codecs="vp8, vorbis"'), 'probably'));
  ok('allows types without a codecs param', () =>
    assert.strictEqual(videoElem.canPlayType('video/webm'), 'probably'));
  ok('blocks 60fps', () =>
    assert.strictEqual(videoElem.canPlayType('video/mp4; codecs="avc1.640032"; framerate=60'), ''));
  ok('allows 30fps', () =>
    assert.strictEqual(videoElem.canPlayType('video/mp4; codecs="avc1.640032"; framerate=30'), 'probably'));
  ok('undefined type returns empty string', () =>
    assert.strictEqual(videoElem.canPlayType(undefined), ''));
  ok('MSE isTypeSupported is patched and blocks', () =>
    assert.strictEqual(FakeMediaSource.isTypeSupported('video/webm; codecs="vp09"'), ''));
  ok('MSE isTypeSupported allows unblocked codecs', () =>
    assert.strictEqual(FakeMediaSource.isTypeSupported('video/mp4; codecs="avc1.42E01E"'), 'maybe'));
}

{
  const q = 'eh264ify=1&block_60fps=0&block_h264=1&block_vp8=0&block_vp9=0&block_av1=0&block_opus=0&block_mp4a=1&disable_LN=0';
  const { videoElem } = runCodecCheck(q);

  ok('blocks multi-codec string containing blocked avc1', () =>
    assert.strictEqual(videoElem.canPlayType('video/mp4; codecs="avc1.42E01E, mp4a.40.2"'), ''));
  ok('blocks mp4a-only string when mp4a blocked', () =>
    assert.strictEqual(videoElem.canPlayType('video/mp4; codecs="mp4a.40.2"'), ''));
  ok('no false block from substring outside codecs param', () =>
    // Old whole-string substring matching would block this when h264 is on.
    assert.strictEqual(videoElem.canPlayType('video/x-avc-stuff; codecs="vp8"'), 'probably'));
}

{
  const { videoElem, FakeMediaSource } = runCodecCheck(PARAMS_ALL_OFF);
  ok('all-off: nothing is blocked', () => {
    assert.strictEqual(videoElem.canPlayType('video/webm; codecs="vp09.00.10.08"'), 'probably');
    assert.strictEqual(videoElem.canPlayType('video/mp4; codecs="avc1.42E01E"'), 'probably');
    assert.strictEqual(FakeMediaSource.isTypeSupported('video/webm; codecs="vp09"'), 'maybe');
  });
}

{
  // Loaded directly by a page (web-accessible resource) without our params:
  // the script must be completely inert.
  const { videoElem, FakeMediaSource } = runCodecCheck('');
  ok('without params: canPlayType untouched', () =>
    assert.strictEqual(videoElem.canPlayType('video/webm; codecs="vp09"'), 'probably'));
  ok('without params: MSE untouched', () =>
    assert.strictEqual(FakeMediaSource.isTypeSupported('video/webm; codecs="vp09"'), 'maybe'));
}

// ---------------------------------------------------------------------------
// inject_ln.js
// ---------------------------------------------------------------------------
console.log('inject_ln.js');

function runLn(query, opts = {}) {
  const instances = [];
  class FakeMutationObserver {
    constructor(cb) { this.cb = cb; instances.push(this); }
    observe(target) { this.target = target; }
    disconnect() { this.disconnected = true; }
  }
  const fakeVideo = { volume: 1 };
  const fakePanel = {
    attributes: {
      getNamedItem: (n) =>
        n === 'aria-valuenow' && opts.panelValue !== undefined
          ? { value: opts.panelValue }
          : null,
    },
  };
  const sandbox = {
    URL,
    MutationObserver: FakeMutationObserver,
    document: {
      currentScript: {
        src: 'moz-extension://abc/src/inject/inject_ln.js' + (query ? '?' + query : ''),
      },
      body: {},
      querySelector: (sel) => {
        if (sel === 'video') return opts.noVideo ? null : fakeVideo;
        if (sel === '.ytp-volume-panel') return fakePanel;
        return null;
      },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(read('src/inject/inject_ln.js'), sandbox);
  return { instances, fakeVideo };
}

{
  const { instances, fakeVideo } = runLn('eh264ify=1&disable_LN=1', { panelValue: '37' });
  ok('starts observing the document', () =>
    assert.strictEqual(instances.length, 1));
  ok('volume panel watcher takes over and applies volume', () => {
    const docObserver = instances[0];
    docObserver.cb([], docObserver); // panel "appears"
    assert.strictEqual(instances.length, 2, 'panel observer created');
    assert.ok(instances[0].disconnected, 'document observer disconnected');
    instances[1].cb(
      [{ attributeName: 'aria-valuenow', target: instances[1].target }],
      instances[1]
    );
    assert.strictEqual(fakeVideo.volume, 0.37);
  });
}

{
  const r = runLn('eh264ify=1&disable_LN=1', { panelValue: '37', noVideo: true });
  ok('no crash when video element is missing', () => {
    r.instances[0].cb([], r.instances[0]);
    r.instances[1].cb(
      [{ attributeName: 'aria-valuenow', target: r.instances[1].target }],
      r.instances[1]
    );
  });
}

{
  const r = runLn('eh264ify=1&disable_LN=1'); // attribute removed -> getNamedItem null
  ok('no crash when aria-valuenow attribute is removed', () => {
    r.instances[0].cb([], r.instances[0]);
    r.instances[1].cb(
      [{ attributeName: 'aria-valuenow', target: r.instances[1].target }],
      r.instances[1]
    );
  });
}

{
  const r = runLn('eh264ify=1&disable_LN=0');
  ok('does nothing when disable_LN is off', () =>
    assert.strictEqual(r.instances.length, 0));
}

{
  const r = runLn('');
  ok('does nothing without params', () =>
    assert.strictEqual(r.instances.length, 0));
}

// ---------------------------------------------------------------------------
// content_script.js
// ---------------------------------------------------------------------------
console.log('content_script.js');

function runContentScript(storageGet, opts = {}) {
  const appended = [];
  const timers = [];
  const sandbox = {
    URL,
    chrome: {
      runtime: {
        lastError: undefined,
        getURL: (p) => 'moz-extension://abc' + p,
      },
      storage: { local: { get: storageGet } },
    },
    document: {
      head: { appendChild: (el) => appended.push(el) },
      documentElement: { appendChild: (el) => appended.push(el) },
      readyState: opts.readyState || 'loading',
      onreadystatechange: null,
      createElement: () => ({
        _src: '',
        set src(v) { this._src = v; },
        get src() { return this._src; },
        parentNode: { removeChild: (el) => { el.removed = true; } },
        onload: null,
      }),
    },
    setTimeout: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; },
    clearTimeout: (t) => { if (t) t.cleared = true; },
    // Note: no localStorage in the sandbox on purpose. If the content
    // script touches it, a ReferenceError will fail the tests.
  };
  vm.createContext(sandbox);
  vm.runInContext(read('src/content_script.js'), sandbox);
  return { sandbox, appended, timers };
}

{
  const { sandbox, appended } = runContentScript((defaults, cb) => {
    cb(Object.assign({}, defaults, { block_h264: true }));
  });

  ok('injects codec check with settings encoded in URL', () => {
    assert.strictEqual(appended.length, 1);
    const src = appended[0].src;
    assert.ok(src.startsWith('moz-extension://abc/src/inject/inject_codec_check.js?'), src);
    assert.ok(src.includes('eh264ify=1'), src);
    assert.ok(src.includes('block_h264=1'), src);   // saved setting honored
    assert.ok(src.includes('block_vp8=1'), src);    // default
    assert.ok(src.includes('block_vp9=1'), src);    // default
    assert.ok(src.includes('block_av1=1'), src);    // default
    assert.ok(src.includes('block_60fps=0'), src);
    assert.ok(src.includes('block_opus=0'), src);   // unified default
    assert.ok(src.includes('block_mp4a=0'), src);   // unified default
    assert.ok(src.includes('disable_LN=0'), src);
  });

  ok('injects ln script only after document is complete', () => {
    assert.strictEqual(appended.length, 1);
    assert.strictEqual(typeof sandbox.document.onreadystatechange, 'function');
    sandbox.document.readyState = 'complete';
    sandbox.document.onreadystatechange();
    assert.strictEqual(appended.length, 2);
    assert.ok(appended[1].src.includes('inject_ln.js'));
    assert.ok(appended[1].src.includes('disable_LN=0'));
  });

  ok('removes script node after load', () => {
    const el = appended[0];
    el.onload.call(el);
    assert.ok(el.removed);
  });
}

{
  const { appended, timers } = runContentScript(() => {}, { readyState: 'complete' });
  // storage never answers here; trigger the timeout with complete document
  assert.strictEqual(appended.length, 0);
  timers[0].fn();
  ok('timeout falls back to defaults after 100ms', () => {
    assert.strictEqual(timers.length, 1);
    assert.strictEqual(timers[0].ms, 100);
    assert.strictEqual(appended.length, 2); // codec check + ln (readyState complete)
    const src = appended[0].src;
    assert.ok(src.includes('block_vp8=1'));
    assert.ok(src.includes('block_h264=0'));
    assert.ok(src.includes('block_vp9=1'));
    assert.ok(src.includes('block_av1=1'));
    assert.ok(src.includes('block_opus=0'));
    assert.ok(src.includes('block_mp4a=0'));
  });
}

{
  let capturedCb;
  const { appended, timers } = runContentScript((defaults, cb) => { capturedCb = cb; });
  timers[0].fn(); // timeout injects defaults first
  assert.strictEqual(appended.length, 1);
  capturedCb({ block_h264: true }); // late storage response
  ok('late storage response does not double-inject', () =>
    assert.strictEqual(appended.length, 1));
}

{
  const { appended } = runContentScript((defaults, cb) => {
    // Corrupted / unexpected storage contents must be coerced to booleans.
    cb({ block_h264: 'yes', block_vp8: 1, block_vp9: null, block_av1: {} });
  });
  ok('non-boolean storage values are coerced safely', () => {
    const src = appended[0].src;
    assert.ok(src.includes('block_h264=0'), src);
    assert.ok(src.includes('block_vp8=0'), src);
    assert.ok(src.includes('block_vp9=0'), src);
    assert.ok(src.includes('block_av1=0'), src);
  });
}

// ---------------------------------------------------------------------------
// HDR blocking (block_hdr) — uses real YouTube codec strings sampled via
// yt-dlp in December 2026 from HDR10 / Dolby Vision and SDR videos.
// ---------------------------------------------------------------------------
console.log('inject_codec_check.js (HDR)');

const HDR_PARAMS_ON = 'eh264ify=1&block_60fps=0&block_h264=0&block_vp8=0&block_vp9=0&block_av1=0&block_opus=0&block_mp4a=0&disable_LN=0&block_hdr=1';
const HDR_PARAMS_OFF = 'eh264ify=1&block_60fps=0&block_h264=0&block_vp8=0&block_vp9=0&block_av1=0&block_opus=0&block_mp4a=0&disable_LN=0&block_hdr=0';
const HDR_VP9 = 'video/webm; codecs="vp09.02.11.10.01.09.16.09.00"';
const HDR_AV1 = 'video/mp4; codecs="av01.0.00M.10.0.110.09.16.09.0"';
const SDR_VP9 = 'video/webm; codecs="vp09.00.10.08"';
const SDR_AV1 = 'video/mp4; codecs="av01.0.00M.08"';

{
  const { videoElem, FakeMediaSource } = runCodecCheck(HDR_PARAMS_ON);
  ok('hdr=1: blocks HDR VP9 (10-bit, PQ)', () =>
    assert.strictEqual(videoElem.canPlayType(HDR_VP9), ''));
  ok('hdr=1: blocks HDR AV1', () =>
    assert.strictEqual(videoElem.canPlayType(HDR_AV1), ''));
  ok('hdr=1: allows SDR VP9', () =>
    assert.strictEqual(videoElem.canPlayType(SDR_VP9), 'probably'));
  ok('hdr=1: allows SDR AV1', () =>
    assert.strictEqual(videoElem.canPlayType(SDR_AV1), 'probably'));
  ok('hdr=1: VP8 is never treated as HDR', () =>
    assert.strictEqual(videoElem.canPlayType('video/webm; codecs="vp8"'), 'probably'));
  ok('hdr=1: bare vp9 token fails open', () =>
    assert.strictEqual(videoElem.canPlayType('video/webm; codecs="vp9"'), 'probably'));
  ok('hdr=1: h264 unaffected', () =>
    assert.strictEqual(videoElem.canPlayType('video/mp4; codecs="avc1.640028"'), 'probably'));
  ok('hdr=1: blocks on PQ transfer even with 08 in the depth field', () =>
    assert.strictEqual(videoElem.canPlayType('video/webm; codecs="vp09.02.11.08.01.09.16.09.00"'), ''));
  ok('hdr=1: blocks HLG transfer (18)', () =>
    assert.strictEqual(videoElem.canPlayType('video/webm; codecs="vp09.02.11.08.01.09.18.09.00"'), ''));
  ok('hdr=1: non-numeric depth field fails open', () =>
    assert.strictEqual(videoElem.canPlayType('video/webm; codecs="vp09.02.11.10abc.01.09.13.09.00"'), 'probably'));
  ok('hdr=1: malformed depth still blocks when PQ transfer is present', () =>
    assert.strictEqual(videoElem.canPlayType('video/webm; codecs="vp09.02.11.10abc.01.09.16.09.00"'), ''));
  ok('hdr=1: MSE isTypeSupported blocks HDR AV1', () =>
    assert.strictEqual(FakeMediaSource.isTypeSupported(HDR_AV1), ''));
}

{
  const { videoElem } = runCodecCheck(HDR_PARAMS_OFF);
  ok('hdr=0: HDR streams allowed', () => {
    assert.strictEqual(videoElem.canPlayType(HDR_VP9), 'probably');
    assert.strictEqual(videoElem.canPlayType(HDR_AV1), 'probably');
  });
}

{
  const q = 'eh264ify=1&block_60fps=0&block_h264=0&block_vp8=0&block_vp9=0&block_av1=1&block_opus=0&block_mp4a=0&disable_LN=0&block_hdr=1';
  const { videoElem } = runCodecCheck(q);
  ok('family block still applies with hdr=1 (SDR AV1 blocked by block_av1)', () =>
    assert.strictEqual(videoElem.canPlayType(SDR_AV1), ''));
}

// ---------------------------------------------------------------------------
// block_hdr plumbing through the content script
// ---------------------------------------------------------------------------
console.log('content_script.js (block_hdr)');

{
  const { appended } = runContentScript((defaults, cb) => cb(Object.assign({}, defaults)));
  ok('block_hdr defaults to false and is encoded in the inject URL', () => {
    assert.strictEqual(appended.length, 1);
    assert.ok(appended[0].src.includes('block_hdr=0'), appended[0].src);
  });
}

{
  const { appended } = runContentScript((defaults, cb) => {
    cb(Object.assign({}, defaults, { block_hdr: true }));
  });
  ok('saved block_hdr=true is encoded in the inject URL', () =>
    assert.ok(appended[0].src.includes('block_hdr=1'), appended[0].src));
}

// ---------------------------------------------------------------------------
// Media Capabilities: navigator.mediaCapabilities.decodingInfo() carries
// the codec in video.contentType / audio.contentType and must be gated by
// the same settings, or sites can sidestep the canPlayType and
// isTypeSupported overrides.
// ---------------------------------------------------------------------------
console.log('inject_codec_check.js (mediaCapabilities.decodingInfo)');

const MC_PARAMS = 'eh264ify=1&block_60fps=0&block_h264=0&block_vp8=0&block_vp9=1&block_av1=0&block_opus=0&block_mp4a=1&disable_LN=0&block_hdr=1';
const MC_BLOCKED_VIDEO = {
  type: 'media-source',
  video: {
    contentType: 'video/webm; codecs="vp09.02.11.10.01.09.16.09.00"',
    width: 1920, height: 1080, bitrate: 3000000, framerate: 30,
  },
};
const MC_BLOCKED_AUDIO = {
  type: 'media-source',
  audio: {
    contentType: 'audio/mp4; codecs="mp4a.40.2"',
    channels: 2, bitrate: 128000, samplerate: 44100,
  },
};
const MC_ALLOWED_VIDEO = {
  type: 'media-source',
  video: {
    contentType: 'video/mp4; codecs="avc1.640028"',
    width: 1920, height: 1080, bitrate: 3000000, framerate: 30,
  },
};

(async () => {
  {
    const { fakeMediaCapabilities, mediaCapCalls } = runCodecCheck(MC_PARAMS);
    let r = await fakeMediaCapabilities.decodingInfo(MC_BLOCKED_VIDEO);
    ok('decodingInfo: blocked VP9/HDR config reports unsupported', () => {
      assert.strictEqual(r.supported, false);
      assert.strictEqual(r.smooth, false);
      assert.strictEqual(r.powerEfficient, false);
      assert.strictEqual(r.keySystemAccess, null);
    });
    ok('decodingInfo: blocked config never reaches the original', () =>
      assert.strictEqual(mediaCapCalls.length, 0));

    r = await fakeMediaCapabilities.decodingInfo(MC_BLOCKED_AUDIO);
    ok('decodingInfo: blocked audio config reports unsupported', () =>
      assert.strictEqual(r.supported, false));

    r = await fakeMediaCapabilities.decodingInfo(MC_ALLOWED_VIDEO);
    ok('decodingInfo: allowed config delegates to the original', () => {
      assert.strictEqual(r.supported, true);
      assert.strictEqual(mediaCapCalls.length, 1);
    });
  }

  {
    // Loaded without the marker (e.g. directly by a page): inert.
    const { fakeMediaCapabilities, mediaCapCalls } = runCodecCheck('');
    const r = await fakeMediaCapabilities.decodingInfo(MC_BLOCKED_VIDEO);
    ok('decodingInfo: untouched without the eh264ify marker', () => {
      assert.strictEqual(r.supported, true);
      assert.strictEqual(mediaCapCalls.length, 1);
    });
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();