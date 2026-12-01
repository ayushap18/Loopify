# Packaging and distribution

Build the extension from the repository root with Python 3.9 or later:

```sh
python3 scripts/package_extension.py docs/downloads/Loopify-1.1.2.zip
```

The script produces a deterministic ZIP, validates its entries, and prints a SHA-256 checksum. The archive has `manifest.json` at its root. It includes the extension runtime, icons, quick start, and license. Update the version in `manifest.json`, rebuild the ZIP, and update the website and README download links together.

Chrome supports loading the extracted package from `chrome://extensions` in Developer mode. For a Chrome Web Store submission, complete the store listing and privacy disclosures, justify requested permissions, and test the exact build submitted for review. The public privacy notice is available on the launch site. [Chrome Web Store publishing](https://developer.chrome.com/docs/webstore/publish) · [Loopify privacy notice](https://ayushap18.github.io/Loopify/privacy.html)

Spotify account access depends on the app’s quota mode. Development apps can work for authorized testers. Wider distribution requires an independent eligibility and policy review. Spotify restricts mixing or overlapping its content, so review cross-track sequencing and the stereo processing of captured Spotify audio before a Store submission. Keep recording, tempo processing, and waveform generation in local-file practice. [Spotify quota modes](https://developer.spotify.com/documentation/web-api/concepts/quota-modes) · [Spotify Developer Policy](https://developer.spotify.com/policy)

## Release verification plan

1. **Check keyboard behavior.** Run `node --test tests/*.cjs`. In the focused deck, capture a range with I and O, save it, recall it by number, and start a loop. Stop and press R to recall the loop. Test Space on the page and on a focused button, Enter on a saved cut, both arrow step sizes on a marker, and ordinary typing in the cut editor. Open help with ? and close it with Escape.
2. **Exercise playback and persistence.** Save two named cuts, reorder them, export and import their backup, and reopen the deck. On a real Spotify device, switch tabs, recall the second cut, pause, and wait beyond its boundary. Check device changes, an expired session, and recovery from rate limiting.
3. **Check audio paths.** Load a local recording, select a waveform region, change speed, enable the ramp, and stop. On the Spotify web player, check each stereo channel on headphones, bypass the mixer, and confirm normal output returns.
4. **Verify the delivered build.** Extract the generated ZIP, load that folder in Chrome, and verify its manifest, icons, and popup. Run the website sessions at desktop and mobile widths. Publish the versioned download and compare its SHA-256 with the tested archive.
