/**
 * The MIT License (MIT)
 *
 * Copyright (c) 2019 alextrv
 * Copyright (c) 2015 erkserkserks
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

// This content script runs in an isolated environment and cannot modify any
// javascript variables on the youtube page. Thus, we have to inject another
// script into the DOM.
//
// The user's settings are passed to the injected (page-context) scripts as
// query parameters on their own extension URL. The page cannot tamper with
// them: this content script sets the src attribute when it injects the
// scripts, before any page script runs, and the injected scripts read the
// settings from their own load URL. This replaces the old localStorage
// cache, which any script on the page could read and modify, and which the
// injected scripts could read before chrome.storage.local.get() had
// populated it.

// Default option values, used when chrome.storage.local has no saved value.
const DEFAULT_OPTIONS = {
  block_60fps: false,
  block_h264: false,
  block_vp8: true,
  block_vp9: true,
  block_av1: true,
  block_hdr: false,
  block_opus: false,
  block_mp4a: false,
  disable_LN: false
};

const OPTION_KEYS = Object.keys(DEFAULT_OPTIONS);

// chrome.storage.local.get() is async. Wait for it so the injected scripts
// receive the user's saved settings, but never wait longer than this: if
// storage does not answer in time, fall back to the defaults so that the
// extension keeps working.
const STORAGE_TIMEOUT_MS = 100;

function injectExtensionScript(path, settings) {
  // Encode the settings as query parameters ('1' = enabled). The injected
  // scripts parse them back out of document.currentScript.src.
  let url = chrome.runtime.getURL(path);
  url += '?eh264ify=1';
  for (const key of OPTION_KEYS) {
    url += '&' + key + '=' + (settings[key] === true ? '1' : '0');
  }

  const script = document.createElement('script');
  script.src = url;
  script.onload = function() {
    // Remove <script> node after the script runs.
    if (this.parentNode) {
      this.parentNode.removeChild(this);
    }
  };
  (document.head || document.documentElement).appendChild(script);
}

function injectPageScripts(settings) {
  injectExtensionScript('/src/inject/inject_codec_check.js', settings);

  // The loudness-normalization fix needs document.body, so wait until the
  // document is fully loaded.
  const injectLn = () =>
    injectExtensionScript('/src/inject/inject_ln.js', settings);
  if (document.readyState === 'complete') {
    injectLn();
  } else {
    document.onreadystatechange = function() {
      if (document.readyState === 'complete') {
        injectLn();
      }
    };
  }
}

let injected = false;
function injectOnce(settings) {
  if (injected) {
    return;
  }
  injected = true;

  // Coerce every setting to a boolean so that only known-good values reach
  // the page context, even if chrome.storage.local holds unexpected data.
  const coerced = {};
  for (const key of OPTION_KEYS) {
    coerced[key] = settings[key] === true;
  }
  injectPageScripts(coerced);
}

const timeoutId = setTimeout(function() {
  injectOnce(DEFAULT_OPTIONS);
}, STORAGE_TIMEOUT_MS);

try {
  chrome.storage.local.get(DEFAULT_OPTIONS, function(options) {
    clearTimeout(timeoutId);
    if (chrome.runtime.lastError) {
      injectOnce(DEFAULT_OPTIONS);
      return;
    }
    injectOnce(options);
  });
} catch (e) {
  clearTimeout(timeoutId);
  injectOnce(DEFAULT_OPTIONS);
}