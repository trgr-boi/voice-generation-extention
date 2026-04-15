# Extension Architecture

This extension is split into three runtime scripts plus the popup UI.

## `background.js`

Owns the browser-side workflow:

- Receives messages from the popup and content script.
- Stores selected text history and captured MP3 history in `browser.storage.local`.
- Opens the voice-generator tab, injects `content.js`, and sends the pending payload.
- Handles Audiobookshelf connection checks, destination lookups, and MP3 publishing.

## `content.js`

Runs on the voice-generator site and automates the page:

- Fills the text input with the pending selection.
- Clicks generate/download controls when they become available.
- Captures generated MP3 URLs or blob data.
- Sends captured audio back to the background script for storage.

## `popup.html`, `popup.css`, `popup.js`

Provide the extension UI:

- Shows selection history and generated MP3s.
- Lets the user toggle auto-generate and theme settings.
- Manages Audiobookshelf connection settings and destination selection.
- Publishes stored MP3 entries on demand.

## Storage keys

- `selectionHistory` keeps previous text selections.
- `mp3History` keeps captured audio entries.
- `autoGenerate` controls whether the voice-generator page starts automatically.
- `popupTheme` stores the popup theme preference.
- `audiobookshelfSettings` stores server and destination settings.
