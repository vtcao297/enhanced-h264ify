# About
enhanced-h264ify is a fork of well-known h264ify extension for Firefox/Chrome which blocks VP8/VP9 codecs on YouTube, so that you can use H264 only. This may be useful because there are lots of devices on the market which support H264 hardware decoding and do not support VP8/VP9.

This extension has new features such as manual blocking of H264, VP8, VP9, AV1, Opus, AAC codecs, HDR video and 60fps video. By default it blocks the VP8, VP9 and AV1 video codecs; H264, Opus, AAC and HDR are played unless you block them manually.
The HDR toggle parses VP9/AV1 codec strings: a stream is treated as HDR when it is 10-bit or deeper, or when it signals the PQ or HLG transfer function (HDR10, Dolby Vision). VP8 is 8-bit only and is never blocked as HDR.
It works only on YouTube.

# Installation
Install for Firefox: https://addons.mozilla.org/en-US/firefox/addon/enhanced-h264ify/

Install for Chrome: https://chrome.google.com/webstore/detail/enhanced-h264ify/omkfmpieigblcllmkgbflkikinpkodlk
