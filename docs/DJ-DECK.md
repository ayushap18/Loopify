# Loopify DJ deck design plan

1. Put connection, track identity, and transport status together. Reserve a fixed square for a locally drawn platter and the remaining width for track titles.
2. Arrange controls in performance order. The amber row sets the cue. The mint row starts, stops, and saves the loop. Keep start, end, and duration visible below both rows.
3. Tie effects to interaction. Pad hover and keyboard focus light the pad. Activation depresses it. The platter turns and the decorative meter moves while the loop scheduler runs. Reduced-motion mode keeps the text and indicator light.
4. Keep sound under user control. Pad tones start muted, use a short attack and release, and remember the user's preference.
5. Test both connection states, long track names, keyboard controls, loop start and stop, empty and populated libraries, and reduced motion. Test real playback with an active Spotify Premium device and the registered extension callback.
