<div align="center">
  <img src="docs/site/readme-banner.png" width="100%" alt="Loopify. Hear that part again. Open-source practice deck.">
</div>

# Loopify

An open-source Chrome practice deck for close listening. Mark a passage in Spotify, save it as a named cut, and recall it from the timeline. For audio on your computer, use the waveform editor and tempo controls to work a section up to speed.

**[Launch site](https://ayushap18.github.io/Loopify/) · [Play the browser demo](https://ayushap18.github.io/Loopify/#demo) · [Setup guide with screenshots](https://ayushap18.github.io/Loopify/guide.html) · [Download extension ZIP](https://ayushap18.github.io/Loopify/downloads/Loopify-1.1.2.zip)**

| Loop a passage | Organize your cuts | Work up to tempo |
| --- | --- | --- |
| Capture in and out points, type exact times, or audition from the start. | Save multiple cuts per track with names, colors, and notes. Back them up as JSON. | Load your own audio, select a waveform region, and practice with pitch-preserving playback. |

## Choose your workspace

| Workspace | Best for | How to open it |
| --- | --- | --- |
| Spotify deck | Capturing a passage as you hear it, organizing cuts, and playing them in sequence | Open Loopify from the Chrome toolbar on the Spotify web player. Choose **Open deck** before starting a longer session and keep that tab open. |
| Local practice | Rehearsing a recording at a different speed or selecting boundaries against its waveform | Choose **Local practice** and open an audio file that Chrome can decode. The player processes the file in your browser. |
| Interactive demo | Exploring the controls before connecting an account | Open the [browser demo](https://ayushap18.github.io/Loopify/#demo) to loop an original sample without an account. |

## Install and connect

The [illustrated setup guide](https://ayushap18.github.io/Loopify/guide.html) walks through downloading, loading the extension, connecting Spotify, and saving your first cut.

1. Download and extract the [extension ZIP](https://ayushap18.github.io/Loopify/downloads/Loopify-1.1.2.zip). Keep the extension folder in a permanent location. Chrome can assign a different extension ID if you move an unpacked extension.
2. In Chrome 116 or later, open `chrome://extensions`, enable **Developer mode**, and choose **Load unpacked**. Select the directory containing [manifest.json](manifest.json).
3. For your own Spotify integration, create a Web API app in the Spotify Developer Dashboard and set `CLIENT_ID` in [background.js](background.js) to its public client ID. Copy the extension ID from Chrome and register the exact redirect URI shown below in that Spotify app. Save the settings, then reload Loopify in Chrome. Authentication uses OAuth with PKCE and requires only the public client ID.
4. With a Spotify Premium account and an active playback device, play a track in the Spotify web player. Open Loopify and select **Connect Spotify**. For a development-mode app, check that the listening account has access in the app dashboard. [Spotify Developer Dashboard](https://developer.spotify.com/dashboard)

```text
https://<your-chrome-extension-id>.chromiumapp.org/spotify_callback
```

## Capture a cut

Select **Set start** when the phrase begins and **Set end** when it finishes, or drag across the track ruler to mark both boundaries. Select **Start loop** to hear the passage repeat. Under **Edit cut**, you can type exact times, zoom into the selection, or audition from its start. **Recall last loop** restores and plays the last loop you ran on the current track in this deck session.

Give the passage a name such as *Verse entrance*, then select **Save cut**. Repeat for the next passage. **Cuts in this track** lists them in playback order. Select a saved cut to revise its boundaries, notes, or color. Choose **Update cut** to keep the edit or **Save as copy** to keep both versions.

Spotify controls operate through the active device. Network and device latency affect when a seek takes effect. **Auto cue** depends on Spotify Audio Analysis access. The 4-, 8-, and 16-second quick cuts work from the playhead using the track duration.

## Build a practice sequence

- **Play cuts** plays the current song’s saved sections in order. Select a cut and use **Move earlier** or **Move later** to change that order.
- **Loop library** searches saved cuts by track, artist, name, or note. **Undo delete** restores the most recent removal in the current session.
- **Export cuts** creates a JSON backup containing the timing, order, labels, and notes. Import merges new cut IDs into the library.
- **Export to playlist** creates a private Spotify playlist with the referenced tracks. Use the JSON backup to preserve the cut boundaries.

## Practice a local recording

Open **Local practice**, choose a file, and drag across the waveform or enter start and end times. **Play region on repeat** loops the selection. Adjust practice speed from **0.25× to 1.5×** with browser pitch preservation. Enable the speed ramp to increase playback by 0.05× per repeat until normal speed.

For beat-aligned selections, enter the recording’s tempo and the time of a known beat, then enable **Snap to beat** before dragging. Local practice works independently of your Spotify login.

## Controls and audio

| Shortcut | Action |
| --- | --- |
| Space | Play or pause Spotify |
| I / O | Capture the start / end point |
| R | Recall the last loop on this track |
| 1–9 | Select a saved cut in the current track |
| Left / Right on a focused marker | Move the boundary by 0.1 seconds. Hold Shift for 1 second. |

Press **?** to open the keyboard guide and **Esc** to close it. Letter and number shortcuts work after a deck button receives focus. Space activates a focused button, and text fields retain normal typing.

Open Loopify from the toolbar **on the Spotify web player tab** to enable **Stereo output**. The two sliders adjust that tab’s left and right channels independently. **Reset to 100%** restores unity gain. **Bypass mixer** returns audio to the normal tab output. Spotify Connect playback on another device uses that device’s audio path. **Pad sound** controls the extension’s optional interface tones separately.

## Storage and troubleshooting

Spotify tokens, saved cuts, and sound preferences use Chrome extension storage. Export a cut backup before removing the extension or changing Chrome profiles.

| Symptom | What to check |
| --- | --- |
| The authorization page fails to load | Match the client ID and full callback URI to the same Spotify app. Check the ID of the installed extension after moving its folder. |
| Spotify connects but playback controls fail | Start playback in Spotify, select the intended device, and check account access. Use **Reconnect** if the session has expired. |
| A loop ends when the toolbar popup closes | Start the session in **Open deck**. The playback controller runs in the open deck page. |
| Stereo output asks for a reload | Reload Loopify in `chrome://extensions`, then invoke it from the toolbar on the Spotify tab. |

## Launch site

GitHub Pages publishes the static site from [`docs/`](docs/index.html) on `main`. The updates panel reads recent public commits using the GitHub REST API and links back to GitHub when the feed is unavailable. To preview it locally, serve the `docs` directory with `python3 -m http.server 8000 --directory docs` and open `http://localhost:8000`.

The site uses Pico CSS, Barlow Condensed, and IBM Plex Mono. Their licenses are included with the [site assets](docs/site/). The demo beat and waveform artwork were created for Loopify.

## License

Loopify is distributed under the [MIT License](LICENSE).

[Privacy notice](https://ayushap18.github.io/Loopify/privacy.html) · [Distribution review](docs/RELEASE.md)
