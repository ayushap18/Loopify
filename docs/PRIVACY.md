# Loopify data handling

Loopify requests playback and playlist access from Spotify when you connect. The extension stores the authorization response, including the refresh token, in local Chrome extension storage. It sends access tokens to Spotify to read playback state and control the active device. Album covers load from the artwork URLs returned by Spotify. The player integration injects its SDK loader and supplies the current access token to the injected extension script.

Cut names, notes, track references, timing and interface preferences are stored in the browser. Playlist export sends track references to Spotify. JSON export creates a file you control. The deck uses local browser state to coordinate transport commands and rate limiting.

When you enable the mixer, Chrome supplies the Spotify tab's audio to an offscreen extension document for local left and right gain processing. Bypass releases the stream. Local practice reads only the audio file you select and decodes it in the browser. Neither feature uploads recordings to a Loopify service.

Use the library controls to delete saved cuts. Uninstalling the extension removes its extension storage. To withdraw Spotify authorization, remove the app in your Spotify account's app access settings.
