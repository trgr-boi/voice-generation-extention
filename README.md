# Selection to Voice Generator

Selection to Voice Generator is a browser extension that turns selected text into spoken audio on voice-generator.com, stores generated MP3 history, and optionally publishes MP3 files to Audiobookshelf.

## What it does

- Adds a context menu action for selected text: send to voice generator.
- Opens the voice-generator page and auto-fills the selected text.
- Optionally clicks Generate and Download automatically.
- Captures generated MP3 entries and keeps a local history.
- Provides a popup UI to review text and MP3 history.
- Supports publishing saved MP3 entries to Audiobookshelf.

## How it works

1. You select text on a page and use the context menu command.
2. The background script stores the selection, opens voice-generator.com, and sends a payload.
3. The content script automates input, generation, and download on the voice-generator page.
4. MP3 metadata is sent back and stored in extension local storage.
5. You manage entries and Audiobookshelf publishing from the popup.

See architecture details in [docs/architecture.md](architecture.md).

## Project structure

- [manifest.json](../manifest.json): extension manifest, permissions, content script registration.
- [background.js](../background.js): orchestration, storage, Audiobookshelf API flows.
- [content.js](../content.js): page automation on voice-generator.com and MP3 capture.
- [popup.html](../popup.html): popup UI markup.
- [popup.css](../popup.css): popup styling.
- [popup.js](../popup.js): popup behavior, history rendering, settings, publish actions.
- [docs/architecture.md](architecture.md): runtime responsibilities and storage keys.

## Setup (development)

1. Open your browser extension debugging page.
2. Load this folder as a temporary extension.
3. Confirm host access for voice-generator.com and your Audiobookshelf server.
4. Use the extension popup to configure settings.

## Usage

1. Select text on any page.
2. Right-click and choose send to voice gen.
3. The extension opens voice-generator.com and starts the workflow.
4. Open the popup to:

- Toggle auto generate.
- Save current audio from the active voice-generator tab.
- Review generated MP3 entries.
- Configure Audiobookshelf and publish an MP3 entry.

## Audiobookshelf configuration

In the popup Settings panel:

- Enable Upload to Audiobookshelf.
- Set Server URL and API token.
- Set publish title.
- Refresh destinations and select Library and Folder.
- Use Test connection to verify access.

## Permissions and host access

Key permissions in the manifest:

- contextMenus: add the text-selection menu action.
- tabs and activeTab: open and interact with target tabs.
- storage: persist history and settings.
- scripting: inject content automation where supported.

Host permissions include:

- <https://voice-generator.com/>* and subdomains.
- <http://thinkpad-server:13378/>* (default Audiobookshelf server).

## Stored data

The extension uses browser.storage.local with these keys:

- selectionHistory: recent selected text entries.
- mp3History: recent generated MP3 entries.
- autoGenerate: controls automatic generate/download behavior.
- popupTheme: popup theme preference.
- audiobookshelfSettings: server and destination settings.

## Notes

- Most of the js is vibe coded. I do know javascript and how to read it, but I don't write it often.
- You need to click the button 3 times for some reason
- If auto-generate is disabled, text is still prefilled on the voice-generator page.
- If an MP3 cannot be detected after generation, the popup Save current audio action can capture it from the active page.
