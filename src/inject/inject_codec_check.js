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

// Everything is wrapped in an IIFE so that nothing leaks into the page's
// global scope and identifiers cannot collide with page scripts or with the
// other injected script.
(function() {
  'use strict';

  // The extension's content script passes the user's settings as query
  // parameters on this script's own URL (see content_script.js). The page
  // cannot forge or modify them: the URL is fixed when the content script
  // injects this script, before any page script runs. If the parameters are
  // missing - e.g. a page loaded this web-accessible resource directly -
  // the script does nothing.
  var currentScript = document.currentScript;
  if (!currentScript || !currentScript.src) {
    return;
  }
  var params;
  try {
    params = new URL(currentScript.src).searchParams;
  } catch (e) {
    return;
  }
  if (params.get('eh264ify') !== '1') {
    return;
  }
  var settings = {
    block_60fps: params.get('block_60fps') === '1',
    block_h264: params.get('block_h264') === '1',
    block_vp8: params.get('block_vp8') === '1',
    block_vp9: params.get('block_vp9') === '1',
    block_av1: params.get('block_av1') === '1',
    block_hdr: params.get('block_hdr') === '1',
    block_opus: params.get('block_opus') === '1',
    block_mp4a: params.get('block_mp4a') === '1',
    disable_LN: params.get('disable_LN') === '1'
  };

  function override() {
    // Override video element canPlayType() function
    var videoElem = document.createElement('video');
    var origCanPlayType = videoElem.canPlayType.bind(videoElem);
    videoElem.__proto__.canPlayType = makeModifiedTypeChecker(origCanPlayType);

    // Override media source extension isTypeSupported() function
    var mse = window.MediaSource;
    // Check for MSE support before use
    if (mse !== undefined) {
      var origIsTypeSupported = mse.isTypeSupported.bind(mse);
      mse.isTypeSupported = makeModifiedTypeChecker(origIsTypeSupported);
    }

    // Override the Media Capabilities API. Sites can also query decoder
    // support for a codec via navigator.mediaCapabilities.decodingInfo(),
    // which bypasses the two functions above; the requested codec travels
    // in video.contentType / audio.contentType.
    var mc = navigator.mediaCapabilities;
    if (mc !== undefined && mc !== null &&
        typeof mc.decodingInfo === 'function') {
      var origDecodingInfo = mc.decodingInfo.bind(mc);
      mc.decodingInfo = makeModifiedDecodingInfo(origDecodingInfo);
    }
  }

  // Extract the codec identifiers from the `codecs` parameter of a MIME
  // type, lowercased and trimmed. Examples:
  //   'video/webm; codecs="vp09.00.10.08"'      -> ['vp09.00.10.08']
  //   'video/mp4;codecs=avc1.42E01E,mp4a.40.2'  -> ['avc1.42e01e', 'mp4a.40.2']
  function getCodecTokens(type) {
    var match = /codecs\s*=\s*(?:"([^"]+)"|([^;\s]+))/i.exec(type);
    if (!match) {
      return [];
    }
    var value = match[1] !== undefined ? match[1] : match[2];
    return value
      .split(',')
      .map(function(token) { return token.trim().toLowerCase(); })
      .filter(function(token) { return token.length > 0; });
  }

  // Detect HDR-capable VP9/AV1 streams from a codec token. HDR requires
  // 10-bit or deeper color, and HDR streams additionally signal their
  // transfer function (16 = PQ, used by HDR10 and Dolby Vision; 18 = HLG)
  // in the extended codec string. The field layout was derived from codec
  // strings actually served by YouTube (sampled December 2026):
  //
  //   SDR VP9: vp09.00.10.08      HDR VP9: vp09.02.11.10.01.09.16.09.00
  //   SDR AV1: av01.0.00M.08      HDR AV1: av01.0.00M.10.0.110.09.16.09.0
  //
  // Dot-separated fields; index 3 is the bit depth (08/10/12) for both
  // codecs, and in the extended form the transfer function sits at index 6
  // for vp09 and index 7 for av01. VP8 is 8-bit only and can never be HDR.
  // Tokens too short to carry this information, or with a non-numeric
  // depth field, fail open (treated as not HDR), so a guess never breaks
  // playback.
  function tokenIsHdr(token) {
    var fields = token.split('.');
    var isVp9 = fields[0] === 'vp09';
    var isAv1 = fields[0] === 'av01';
    if (!isVp9 && !isAv1) {
      return false;
    }
    if (fields.length >= 4 && /^\d+$/.test(fields[3])) {
      var bitDepth = parseInt(fields[3], 10);
      if (bitDepth >= 10) {
        return true;
      }
    }
    var transferIdx = isVp9 ? 6 : 7;
    if (fields.length > transferIdx) {
      if (fields[transferIdx] === '16' || fields[transferIdx] === '18') {
        return true;
      }
    }
    return false;
  }

  // Collect the codec prefixes the user asked to block. The settings are
  // fixed for the lifetime of this script, so compute the list once.
  var disallowedPrefixes = [];
  if (settings.block_h264 === true) {
    disallowedPrefixes.push('avc');
  }
  if (settings.block_vp8 === true) {
    disallowedPrefixes.push('vp8');
  }
  if (settings.block_vp9 === true) {
    disallowedPrefixes.push('vp9', 'vp09');
  }
  if (settings.block_av1 === true) {
    disallowedPrefixes.push('av01', 'av99');
  }
  if (settings.block_opus === true) {
    disallowedPrefixes.push('opus');
  }
  if (settings.block_mp4a === true) {
    disallowedPrefixes.push('mp4a');
  }

  // True if the user's settings require reporting this MIME type as
  // unsupported. Only codecs declared in the type's `codecs` parameter
  // are matched, so that unrelated substrings elsewhere in the string
  // cannot trigger a false block.
  function typeIsBlocked(type) {
    if (typeof type !== 'string') {
      return false;
    }
    var tokens = getCodecTokens(type);
    for (var t = 0; t < tokens.length; t++) {
      var token = tokens[t];
      for (var i = 0; i < disallowedPrefixes.length; i++) {
        if (token.indexOf(disallowedPrefixes[i]) === 0) {
          return true;
        }
      }
      if (settings.block_hdr === true && tokenIsHdr(token)) {
        return true;
      }
    }
    if (settings.block_60fps === true) {
      var match = /framerate=(\d+)/.exec(type);
      if (match && parseInt(match[1], 10) > 30) {
        return true;
      }
    }
    return false;
  }

  // return a custom MIME type checker that can defer to the original function
  function makeModifiedTypeChecker(origChecker) {
    return function (type) {
      if (type === undefined || type === null) {
        return '';
      }
      if (typeof type !== 'string') {
        type = String(type);
      }
      if (typeIsBlocked(type)) {
        return '';
      }
      // Otherwise, ask the browser
      return origChecker(type);
    };
  }

  // return a modified decodingInfo() that reports configurations whose
  // video.contentType / audio.contentType are blocked as unsupported, so
  // the Media Capabilities API cannot be used to sidestep the overrides
  // above. Everything else defers to the original function, which keeps
  // the browser's native validation and results intact.
  function makeModifiedDecodingInfo(origDecodingInfo) {
    return function (configuration) {
      var video = configuration && configuration.video;
      var audio = configuration && configuration.audio;
      if ((video && typeIsBlocked(video.contentType)) ||
          (audio && typeIsBlocked(audio.contentType))) {
        return Promise.resolve({
          supported: false,
          smooth: false,
          powerEfficient: false,
          keySystemAccess: null,
        });
      }
      return origDecodingInfo(configuration);
    };
  }

  override();
})();