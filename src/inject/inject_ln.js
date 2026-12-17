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

  // The extension's content script passes the settings as query parameters
  // on this script's own URL (see content_script.js); the page cannot forge
  // or modify them. If they are missing, do nothing.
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
  if (params.get('eh264ify') !== '1' || params.get('disable_LN') !== '1') {
    return;
  }

  function useActualVolumeLevel() {
    const volumePanelConfig = { attributes: true };
    const documentConfig = { childList: true, subtree: true };

    const onVolumeChange = (mutationList) => {
      const attr = 'aria-valuenow';
      for (let mutation of mutationList) {
        if (mutation.attributeName == attr) {
          // The video element may have been removed between the mutation
          // being recorded and processed.
          const video = document.querySelector('video');
          if (!video) {
            continue;
          }
          // The attribute may have been removed in the same mutation batch.
          const attrNode = mutation.target.attributes &&
            mutation.target.attributes.getNamedItem(attr);
          if (!attrNode) {
            continue;
          }
          // Get current volume level from player's attribute and set the
          // actual volume.
          const volume = Number(attrNode.value) / 100;
          if (Number.isFinite(volume)) {
            video.volume = volume;
          }
        }
      }
    }

    const onVolumePanelAppear = (mutationList, thisObserver) => {
      const volumePanel = document.querySelector('.ytp-volume-panel');
      if (volumePanel) {
          const observer = new MutationObserver(onVolumeChange);
          observer.observe(volumePanel, volumePanelConfig);
          thisObserver.disconnect();
      }
    }

    if (!document.body) {
      return;
    }
    const documentObserver = new MutationObserver(onVolumePanelAppear);
    documentObserver.observe(document.body, documentConfig);
  }

  useActualVolumeLevel();
})();