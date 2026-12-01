# Packaging and distribution

Build the extension from the repository root with Python 3.9 or later:

```sh
python3 scripts/package_extension.py docs/downloads/Loopify-1.1.1.zip
```

The script produces a deterministic ZIP, validates its entries, and prints a SHA-256 checksum. The archive has `manifest.json` at its root. It includes the extension runtime, icons, quick start, and license. Update the version in `manifest.json`, rebuild the ZIP, and update the website and README download links together.

Chrome supports loading the extracted package from `chrome://extensions` in Developer mode. For a Chrome Web Store submission, complete the store listing and privacy disclosures, justify requested permissions, and test the exact build submitted for review. The public privacy notice is available on the launch site. [Chrome Web Store publishing](https://developer.chrome.com/docs/webstore/publish) · [Loopify privacy notice](https://ayushap18.github.io/Loopify/privacy.html)

Spotify account access depends on the app’s quota mode. Development apps can work for authorized testers. Wider distribution requires an independent eligibility and policy review. Spotify restricts mixing or overlapping its content, so review cross-track sequencing and the stereo processing of captured Spotify audio before a Store submission. Keep recording, tempo processing, and waveform generation in local-file practice. [Spotify quota modes](https://developer.spotify.com/documentation/web-api/concepts/quota-modes) · [Spotify Developer Policy](https://developer.spotify.com/policy)
