const MENU_ID = "send-to-podcast";
const TTS_URL = "https://voice-generator.com/";
const HISTORY_KEY = "selectionHistory";
const HISTORY_LIMIT = 50;
const MP3_HISTORY_KEY = "mp3History";
const MP3_HISTORY_LIMIT = 50;
const AUTO_GENERATE_KEY = "autoGenerate";
const ABS_SETTINGS_KEY = "audiobookshelfSettings";
const DEFAULT_ABS_SETTINGS = {
  enabled: false,
  serverUrl: "http://thinkpad-server:13378",
  apiToken: "",
  publishTitle: "voice-generator",
  libraryId: "",
  folderId: "",
};
const MESSAGE_TYPES = {
  podcastPayload: "PODCAST_PAYLOAD",
  regenerateText: "REGENERATE_TEXT",
  absTestConnection: "ABS_TEST_CONNECTION",
  absFetchDestinations: "ABS_FETCH_DESTINATIONS",
  storeGeneratedMp3: "STORE_GENERATED_MP3",
  absPublishMp3: "ABS_PUBLISH_MP3",
};

class BackgroundMessageController {
  async handle(message) {
    if (!message || !message.type) {
      return;
    }

    try {
      switch (message.type) {
        case MESSAGE_TYPES.regenerateText:
          await runWorkflowForText(message.text, { addHistoryEntry: false });
          return { ok: true };
        case MESSAGE_TYPES.absTestConnection:
          return await testAudiobookshelfConnection(message.settings);
        case MESSAGE_TYPES.absFetchDestinations:
          return await fetchAudiobookshelfDestinations(
            message.settings,
            message.options,
          );
        case MESSAGE_TYPES.storeGeneratedMp3: {
          const result = await addGeneratedMp3(message.entry);
          return { ok: true, ...result };
        }
        case MESSAGE_TYPES.absPublishMp3:
          return await publishMp3ById(
            message.entryId,
            message.settings,
            message.episodeName,
          );
        default:
          return;
      }
    } catch (error) {
      return this.toErrorResponse()(error);
    }
  }

  toErrorResponse(logPrefix) {
    return (error) => {
      if (logPrefix) {
        console.error(logPrefix, error);
      }

      return {
        ok: false,
        error: String(error && error.message ? error.message : error),
      };
    };
  }
}

const messageController = new BackgroundMessageController();

browser.runtime.onInstalled.addListener(() => {
  browser.contextMenus.removeAll(() => {
    browser.contextMenus.create({
      id: MENU_ID,
      title: "send to voice gen",
      contexts: ["selection"],
    });
  });

  browser.storage.local.get(AUTO_GENERATE_KEY).then((result) => {
    if (typeof result[AUTO_GENERATE_KEY] !== "boolean") {
      browser.storage.local.set({ [AUTO_GENERATE_KEY]: true });
    }
  });

  browser.storage.local.get(ABS_SETTINGS_KEY).then((result) => {
    const current = result[ABS_SETTINGS_KEY];
    if (!current || typeof current !== "object") {
      browser.storage.local.set({ [ABS_SETTINGS_KEY]: DEFAULT_ABS_SETTINGS });
      return;
    }

    const normalized = normalizeAbsSettings(current);
    if (JSON.stringify(normalized) !== JSON.stringify(current)) {
      browser.storage.local.set({ [ABS_SETTINGS_KEY]: normalized });
    }
  });
});

browser.contextMenus.onClicked.addListener(async (info) => {
  if (info.menuItemId !== MENU_ID || !info.selectionText) {
    return;
  }

  const selectedText = info.selectionText.trim();
  if (!selectedText) {
    return;
  }

  await runWorkflowForText(selectedText, { addHistoryEntry: true });
});

browser.runtime.onMessage.addListener((message) =>
  messageController.handle(message),
);

class TextToSpeechOrchestrator {
  async runWorkflowForText(text, options = {}) {
    const selectedText = (text || "").trim();
    if (!selectedText) {
      return;
    }

    if (options.addHistoryEntry) {
      await addToHistory(selectedText);
    }

    const filename = this.buildFilename(selectedText);
    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const payload = {
      pendingText: selectedText,
      pendingFilename: filename,
      requestId,
    };

    await browser.storage.local.set(payload);

    const createdTab = await browser.tabs.create({
      url: TTS_URL,
      active: true,
    });
    if (!createdTab.id) {
      return;
    }

    const onUpdated = async (tabId, changeInfo) => {
      if (tabId !== createdTab.id || changeInfo.status !== "complete") {
        return;
      }

      browser.tabs.onUpdated.removeListener(onUpdated);

      try {
        await this.injectContentScript(createdTab.id);
        await this.sendPayloadToTab(createdTab.id, payload);
      } catch (error) {
        console.error("Failed to inject content script:", error);
      }
    };

    browser.tabs.onUpdated.addListener(onUpdated);
  }

  buildFilename(text) {
    const date = new Date().toISOString().slice(0, 10);
    const firstFiveWords = text
      .replace(/[^\w\s-]/g, " ")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 5)
      .join("-");

    const safeStem = firstFiveWords || "podcast";
    return `${date}-${safeStem}.mp3`;
  }

  async injectContentScript(tabId) {
    if (browser.scripting && browser.scripting.executeScript) {
      await browser.scripting.executeScript({
        target: { tabId },
        files: ["content.js"],
      });
      return;
    }

    if (browser.tabs && browser.tabs.executeScript) {
      await browser.tabs.executeScript(tabId, {
        file: "content.js",
      });
      return;
    }

    throw new Error(
      "No supported script injection API available in this browser.",
    );
  }

  async sendPayloadToTab(tabId, payload) {
    const maxAttempts = 8;
    const retryDelayMs = 300;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        await browser.tabs.sendMessage(tabId, {
          type: MESSAGE_TYPES.podcastPayload,
          payload,
        });
        return;
      } catch (error) {
        const isLastAttempt = attempt === maxAttempts - 1;
        if (isLastAttempt) {
          throw error;
        }

        await this.wait(retryDelayMs);
      }
    }
  }

  wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

const orchestrator = new TextToSpeechOrchestrator();

class HistoryManager {
  constructor(storageArea = browser.storage.local) {
    this.storageArea = storageArea;
  }

  async addSelectionText(text) {
    const current = await this.storageArea.get(HISTORY_KEY);
    const history = Array.isArray(current[HISTORY_KEY])
      ? current[HISTORY_KEY]
      : [];

    const entry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
      text,
      createdAt: new Date().toISOString(),
    };

    const nextHistory = [entry, ...history].slice(0, HISTORY_LIMIT);
    await this.storageArea.set({ [HISTORY_KEY]: nextHistory });
    return entry;
  }

  async addMp3Entry(entry) {
    const current = await this.storageArea.get(MP3_HISTORY_KEY);
    const mp3History = Array.isArray(current[MP3_HISTORY_KEY])
      ? current[MP3_HISTORY_KEY]
      : [];

    const nextHistory = [entry, ...mp3History].slice(0, MP3_HISTORY_LIMIT);
    await this.storageArea.set({ [MP3_HISTORY_KEY]: nextHistory });
  }

  async getMp3EntryById(entryId) {
    const result = await this.storageArea.get(MP3_HISTORY_KEY);
    const mp3History = Array.isArray(result[MP3_HISTORY_KEY])
      ? result[MP3_HISTORY_KEY]
      : [];
    return mp3History.find((entry) => entry.id === entryId) || null;
  }

  async updateMp3Entry(entryId, updates) {
    const result = await this.storageArea.get(MP3_HISTORY_KEY);
    const mp3History = Array.isArray(result[MP3_HISTORY_KEY])
      ? result[MP3_HISTORY_KEY]
      : [];

    const nextHistory = mp3History.map((entry) =>
      entry.id === entryId ? { ...entry, ...updates } : entry,
    );

    await this.storageArea.set({ [MP3_HISTORY_KEY]: nextHistory });
  }
}

class AudiobookshelfSettingsStore {
  constructor(storageArea = browser.storage.local) {
    this.storageArea = storageArea;
  }

  async getNormalizedSettings() {
    const result = await this.storageArea.get(ABS_SETTINGS_KEY);
    return normalizeAbsSettings(result[ABS_SETTINGS_KEY]);
  }
}

class Mp3PublishingService {
  constructor({ historyManagerRef, absSettingsStoreRef }) {
    this.historyManagerRef = historyManagerRef;
    this.absSettingsStoreRef = absSettingsStoreRef;
  }

  async addGeneratedMp3(rawEntry) {
    const entry = normalizeMp3Entry(rawEntry);
    if (!entry) {
      throw new Error("Invalid MP3 entry payload");
    }

    await this.historyManagerRef.addMp3Entry(entry);

    const absSettings = await this.absSettingsStoreRef.getNormalizedSettings();
    if (absSettings.enabled) {
      const publishResult = await this.publishMp3Entry(entry.id, absSettings);
      return { published: Boolean(publishResult && publishResult.ok) };
    }

    return { published: false };
  }

  async publishMp3ById(entryId, settingsOverride, episodeNameOverride) {
    if (!entryId) {
      return { ok: false, error: "Missing MP3 entry id" };
    }

    const settings = settingsOverride
      ? normalizeAbsSettings(settingsOverride)
      : await this.absSettingsStoreRef.getNormalizedSettings();
    return this.publishMp3Entry(entryId, settings, {
      episodeName: episodeNameOverride,
    });
  }

  async publishMp3Entry(entryId, settings, options = {}) {
    const normalizedSettings = normalizeAbsSettings(settings);
    if (!normalizedSettings.serverUrl) {
      return { ok: false, error: "Missing server URL" };
    }
    if (!normalizedSettings.apiToken) {
      return { ok: false, error: "Missing API token" };
    }
    if (!normalizedSettings.libraryId || !normalizedSettings.folderId) {
      return { ok: false, error: "Select a library and folder first" };
    }

    const destinationsResult =
      await fetchAudiobookshelfDestinations(normalizedSettings);
    if (!destinationsResult.ok) {
      return {
        ok: false,
        error: destinationsResult.error || "Failed to verify destinations",
      };
    }

    const selectedLibrary = destinationsResult.libraries.find(
      (library) => library.id === normalizedSettings.libraryId,
    );
    if (!selectedLibrary) {
      return { ok: false, error: "Selected library not found on server" };
    }

    const selectedFolder = selectedLibrary.folders.find(
      (folder) => folder.id === normalizedSettings.folderId,
    );
    if (!selectedFolder) {
      return {
        ok: false,
        error: "Selected folder does not belong to selected library",
      };
    }

    const entry = await this.historyManagerRef.getMp3EntryById(entryId);
    if (!entry) {
      return { ok: false, error: "MP3 entry not found" };
    }

    await this.historyManagerRef.updateMp3Entry(entryId, {
      uploadStatus: "uploading",
      uploadError: "",
      uploadUpdatedAt: new Date().toISOString(),
    });

    const dataUrl = await ensureMp3DataUrl(entry);
    const episodeFilename = sanitizeFilename(
      options.episodeName || entry.filename,
    );
    const uploadResult = await uploadToAudiobookshelf(normalizedSettings, {
      dataUrl,
      filename: episodeFilename,
      publishTitle: normalizedSettings.publishTitle,
    });

    if (uploadResult.ok) {
      await this.historyManagerRef.updateMp3Entry(entryId, {
        uploadStatus: "uploaded",
        uploadError: "",
        uploadLibraryId: normalizedSettings.libraryId,
        uploadFolderId: normalizedSettings.folderId,
        uploadLibraryName: selectedLibrary.name,
        uploadFolderName: selectedFolder.name,
        uploadEpisodeName: episodeFilename.replace(/\.mp3$/i, ""),
        uploadUpdatedAt: new Date().toISOString(),
      });
      return { ok: true };
    }

    await this.historyManagerRef.updateMp3Entry(entryId, {
      uploadStatus: "failed",
      uploadError: uploadResult.error || "Upload failed",
      uploadUpdatedAt: new Date().toISOString(),
    });
    return { ok: false, error: uploadResult.error || "Upload failed" };
  }
}

const historyManager = new HistoryManager();
const absSettingsStore = new AudiobookshelfSettingsStore();
const mp3PublishingService = new Mp3PublishingService({
  historyManagerRef: historyManager,
  absSettingsStoreRef: absSettingsStore,
});

class AudiobookshelfConnectionService {
  async testConnection(rawSettings) {
    const settings = normalizeAbsSettings(rawSettings);
    if (!settings.serverUrl) {
      return { ok: false, error: "Missing server URL" };
    }
    if (!settings.apiToken) {
      return { ok: false, error: "Missing API token" };
    }

    const probe = await safeFetch(
      `${settings.serverUrl}/`,
      {},
      { mode: "no-cors" },
    );
    const hostReachable = probe.ok || !probe.networkError;

    const apiPaths = ["/api/libraries", "/api/me", "/api/auth/me", "/api"];
    const authHeaders = [
      { Authorization: `Bearer ${settings.apiToken}` },
      { Authorization: settings.apiToken },
      { "x-access-token": settings.apiToken },
    ];

    let sawUnauthorized = false;
    let sawNetworkError = false;
    const httpStatuses = [];
    const networkErrors = [];

    for (const path of apiPaths) {
      for (const authHeader of authHeaders) {
        const response = await safeFetch(
          `${settings.serverUrl}${path}`,
          authHeader,
        );
        if (response.ok) {
          return { ok: true };
        }

        if (response.networkError) {
          sawNetworkError = true;
          if (response.error) {
            networkErrors.push(response.error);
          }
          continue;
        }

        if (response.status === 401 || response.status === 403) {
          sawUnauthorized = true;
          continue;
        }

        httpStatuses.push(response.status);
      }
    }

    if (sawUnauthorized) {
      return { ok: false, error: "Unauthorized (check API token)" };
    }

    if (sawNetworkError) {
      const bridgeResult = await testAudiobookshelfConnectionViaTab(settings);
      if (bridgeResult.ok) {
        return { ok: true };
      }
      if (bridgeResult.unauthorized) {
        return { ok: false, error: "Unauthorized (check API token)" };
      }

      const firstNetworkError = networkErrors.length
        ? networkErrors[0]
        : "NetworkError";
      if (bridgeResult.error) {
        return {
          ok: false,
          error: `NetworkError in extension context. Tab bridge result: ${bridgeResult.error}`,
        };
      }

      if (hostReachable) {
        return {
          ok: false,
          error:
            "Server reachable, but API fetch blocked in extension context. Check CORS/reverse proxy rules. " +
            firstNetworkError,
        };
      }

      return {
        ok: false,
        error:
          "Network error. Confirm URL/port and firewall reachability from Firefox extension context. " +
          firstNetworkError,
      };
    }

    const statusLabel = httpStatuses.length
      ? `HTTP ${Array.from(new Set(httpStatuses)).join(",")}`
      : "No API response";
    return { ok: false, error: statusLabel };
  }

  async fetchDestinations(rawSettings, options = {}) {
    const settings = normalizeAbsSettings(rawSettings);
    const allowBridge = options.allowBridge !== false;
    if (!settings.serverUrl) {
      return { ok: false, error: "Missing server URL" };
    }
    if (!settings.apiToken) {
      return { ok: false, error: "Missing API token" };
    }

    const direct = await fetchAudiobookshelfJson(settings, "/api/libraries");
    if (direct.ok) {
      return {
        ok: true,
        libraries: normalizeDestinationLibraries(direct.data),
      };
    }

    if (!allowBridge) {
      return { ok: false, error: direct.error || "Failed" };
    }

    const bridge = await fetchAudiobookshelfJsonViaTab(
      settings,
      "/api/libraries",
    );
    if (bridge.ok) {
      return {
        ok: true,
        libraries: normalizeDestinationLibraries(bridge.data),
      };
    }

    return { ok: false, error: bridge.error || direct.error || "Failed" };
  }
}

const absConnectionService = new AudiobookshelfConnectionService();

async function runWorkflowForText(text, options = {}) {
  return orchestrator.runWorkflowForText(text, options);
}

async function addToHistory(text) {
  await historyManager.addSelectionText(text);
}

async function addGeneratedMp3(rawEntry) {
  return mp3PublishingService.addGeneratedMp3(rawEntry);
}

async function publishMp3ById(entryId, settingsOverride, episodeNameOverride) {
  return mp3PublishingService.publishMp3ById(
    entryId,
    settingsOverride,
    episodeNameOverride,
  );
}

async function publishMp3Entry(entryId, settings, options = {}) {
  return mp3PublishingService.publishMp3Entry(entryId, settings, options);
}

function normalizeMp3Entry(rawEntry) {
  if (!rawEntry || typeof rawEntry !== "object") {
    return null;
  }

  const sourceUrl =
    typeof rawEntry.sourceUrl === "string" ? rawEntry.sourceUrl.trim() : "";
  const dataUrl =
    typeof rawEntry.dataUrl === "string" ? rawEntry.dataUrl.trim() : "";
  const filename = sanitizeFilename(rawEntry.filename);

  if (!sourceUrl && !dataUrl) {
    return null;
  }

  return {
    id:
      typeof rawEntry.id === "string" && rawEntry.id
        ? rawEntry.id
        : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    filename,
    createdAt:
      typeof rawEntry.createdAt === "string" && rawEntry.createdAt
        ? rawEntry.createdAt
        : new Date().toISOString(),
    sourceUrl,
    dataUrl,
    uploadStatus:
      typeof rawEntry.uploadStatus === "string"
        ? rawEntry.uploadStatus
        : "captured",
    uploadError:
      typeof rawEntry.uploadError === "string" ? rawEntry.uploadError : "",
    uploadUpdatedAt:
      typeof rawEntry.uploadUpdatedAt === "string"
        ? rawEntry.uploadUpdatedAt
        : new Date().toISOString(),
  };
}

function sanitizeFilename(value) {
  const fallback = `voice-${new Date().toISOString().slice(0, 10)}.mp3`;
  if (!value || typeof value !== "string") {
    return fallback;
  }

  const cleaned = value
    .trim()
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");

  if (!cleaned) {
    return fallback;
  }

  return cleaned.toLowerCase().endsWith(".mp3") ? cleaned : `${cleaned}.mp3`;
}

async function testAudiobookshelfConnection(rawSettings) {
  return absConnectionService.testConnection(rawSettings);
}

async function fetchAudiobookshelfDestinations(rawSettings, options) {
  return absConnectionService.fetchDestinations(rawSettings, options);
}

async function fetchAudiobookshelfJson(settings, path) {
  const authHeaders = [
    { Authorization: `Bearer ${settings.apiToken}` },
    { Authorization: settings.apiToken },
    { "x-access-token": settings.apiToken },
  ];

  for (const headers of authHeaders) {
    try {
      const response = await fetch(`${settings.serverUrl}${path}`, {
        method: "GET",
        headers,
        cache: "no-store",
      });

      if (response.ok) {
        const data = await response.json();
        return { ok: true, data };
      }

      if (response.status === 401 || response.status === 403) {
        return { ok: false, error: "Unauthorized (check API token)" };
      }
    } catch {
      // Continue with next header format.
    }
  }

  return { ok: false, error: "Failed to fetch libraries" };
}

async function fetchAudiobookshelfJsonViaTab(settings, path) {
  let tabId = null;
  try {
    const tab = await browser.tabs.create({
      url: settings.serverUrl,
      active: false,
    });
    tabId = tab.id;
    if (!tabId) {
      return { ok: false, error: "Could not open bridge tab" };
    }

    await waitForTabComplete(tabId, 12000);

    const result = await browser.scripting.executeScript({
      target: { tabId },
      func: async (apiPath, token) => {
        const headersList = [
          { Authorization: `Bearer ${token}` },
          { Authorization: token },
          { "x-access-token": token },
        ];

        for (const headers of headersList) {
          try {
            const response = await fetch(
              `${window.location.origin}${apiPath}`,
              {
                method: "GET",
                headers,
                cache: "no-store",
              },
            );

            if (response.ok) {
              return { ok: true, data: await response.json() };
            }

            if (response.status === 401 || response.status === 403) {
              return { ok: false, error: "Unauthorized (check API token)" };
            }
          } catch (error) {
            // Try next header format.
          }
        }

        return { ok: false, error: "Bridge fetch failed" };
      },
      args: [path, settings.apiToken],
    });

    return result && result[0] && result[0].result
      ? result[0].result
      : { ok: false, error: "No bridge response" };
  } catch (error) {
    return {
      ok: false,
      error: String(error && error.message ? error.message : error),
    };
  } finally {
    if (tabId) {
      try {
        await browser.tabs.remove(tabId);
      } catch {
        // Ignore cleanup failures.
      }
    }
  }
}

function normalizeDestinationLibraries(rawData) {
  const list = Array.isArray(rawData)
    ? rawData
    : Array.isArray(rawData && rawData.libraries)
      ? rawData.libraries
      : [];

  return list
    .map((library) => {
      const id = extractId(library);
      if (!id) {
        return null;
      }

      const folders = Array.isArray(library.folders)
        ? library.folders
        : Array.isArray(library.libraryFolders)
          ? library.libraryFolders
          : [];

      return {
        id,
        name: library.name || id,
        folders: folders
          .map((folder) => {
            const folderId = extractId(folder);
            if (!folderId) {
              return null;
            }

            return {
              id: folderId,
              name: folder.fullPath || folder.path || folder.name || folderId,
            };
          })
          .filter(Boolean),
      };
    })
    .filter(Boolean);
}

function extractId(value) {
  if (!value || typeof value !== "object") {
    return "";
  }

  if (typeof value.id === "string" && value.id) {
    return value.id;
  }
  if (typeof value.libraryId === "string" && value.libraryId) {
    return value.libraryId;
  }
  if (typeof value.folderId === "string" && value.folderId) {
    return value.folderId;
  }

  return "";
}

async function getMp3EntryById(entryId) {
  return historyManager.getMp3EntryById(entryId);
}

async function updateMp3Entry(entryId, updates) {
  await historyManager.updateMp3Entry(entryId, updates);
}

async function ensureMp3DataUrl(entry) {
  if (entry.dataUrl && entry.dataUrl.startsWith("data:")) {
    return entry.dataUrl;
  }

  if (!entry.sourceUrl) {
    throw new Error("MP3 source URL missing");
  }

  const response = await fetch(entry.sourceUrl, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`Failed to fetch MP3 source (HTTP ${response.status})`);
  }

  const blob = await response.blob();
  return blobToDataUrl(blob);
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to convert MP3 blob"));
    reader.readAsDataURL(blob);
  });
}

async function uploadToAudiobookshelf(settings, payload) {
  let tabId = null;
  try {
    const tab = await browser.tabs.create({
      url: settings.serverUrl,
      active: false,
    });
    tabId = tab.id;
    if (!tabId) {
      return { ok: false, error: "Could not open upload bridge tab" };
    }

    await waitForTabComplete(tabId, 12000);

    const result = await browser.scripting.executeScript({
      target: { tabId },
      func: async (uploadPayload, token) => {
        function dataUrlToBlobLocal(dataUrl) {
          const commaIndex = dataUrl.indexOf(",");
          if (commaIndex === -1) {
            throw new Error("Invalid data URL");
          }

          const header = dataUrl.slice(0, commaIndex);
          const body = dataUrl.slice(commaIndex + 1);
          const mimeMatch = header.match(/data:([^;]+)/);
          const mimeType = mimeMatch
            ? mimeMatch[1]
            : "application/octet-stream";

          const bytes = atob(body);
          const buffer = new Uint8Array(bytes.length);
          for (let index = 0; index < bytes.length; index += 1) {
            buffer[index] = bytes.charCodeAt(index);
          }

          return new Blob([buffer], { type: mimeType });
        }

        const authHeaders = [
          { Authorization: `Bearer ${token}` },
          { Authorization: token },
          { "x-access-token": token },
        ];

        for (const headers of authHeaders) {
          try {
            const form = new FormData();
            form.append("title", uploadPayload.title);
            form.append("author", uploadPayload.author);
            form.append("library", uploadPayload.libraryId);
            form.append("folder", uploadPayload.folderId);

            const blob = dataUrlToBlobLocal(uploadPayload.dataUrl);
            form.append("0", blob, uploadPayload.filename);

            const response = await fetch(
              `${window.location.origin}/api/upload`,
              {
                method: "POST",
                headers,
                body: form,
              },
            );

            if (response.ok) {
              return { ok: true };
            }

            if (response.status === 401 || response.status === 403) {
              return {
                ok: false,
                error: "Unauthorized (check API token/upload permissions)",
              };
            }

            const text = await response.text();
            return {
              ok: false,
              error:
                `Upload failed (HTTP ${response.status}) ${text || ""}`.trim(),
            };
          } catch {
            // Try next auth header format.
          }
        }

        return { ok: false, error: "Upload request failed" };
      },
      args: [
        {
          dataUrl: payload.dataUrl,
          filename: payload.filename,
          title: payload.publishTitle,
          author: "Voice Generator",
          libraryId: settings.libraryId,
          folderId: settings.folderId,
        },
        settings.apiToken,
      ],
    });

    return result && result[0] && result[0].result
      ? result[0].result
      : { ok: false, error: "No upload bridge response" };
  } catch (error) {
    return {
      ok: false,
      error: String(error && error.message ? error.message : error),
    };
  } finally {
    if (tabId) {
      try {
        await browser.tabs.remove(tabId);
      } catch {
        // Ignore cleanup failures.
      }
    }
  }
}

async function testAudiobookshelfConnectionViaTab(settings) {
  const apiPaths = ["/api/libraries", "/api/me", "/api/auth/me", "/api"];
  const authHeaders = [
    { Authorization: `Bearer ${settings.apiToken}` },
    { Authorization: settings.apiToken },
    { "x-access-token": settings.apiToken },
  ];

  let tabId = null;
  try {
    const tab = await browser.tabs.create({
      url: settings.serverUrl,
      active: false,
    });
    tabId = tab.id;
    if (!tabId) {
      return { ok: false, error: "Could not open bridge tab" };
    }

    await waitForTabComplete(tabId, 12000);

    const result = await browser.scripting.executeScript({
      target: { tabId },
      func: async (paths, headersList) => {
        const outcomes = [];
        for (const path of paths) {
          for (const headers of headersList) {
            try {
              const response = await fetch(`${window.location.origin}${path}`, {
                method: "GET",
                headers,
                cache: "no-store",
              });

              if (response.ok) {
                return { ok: true };
              }

              outcomes.push(response.status);
            } catch (error) {
              outcomes.push(
                `NET:${String(error && error.message ? error.message : error)}`,
              );
            }
          }
        }

        const hasUnauthorized =
          outcomes.includes(401) || outcomes.includes(403);
        if (hasUnauthorized) {
          return { ok: false, unauthorized: true };
        }

        const statusValues = outcomes.filter((value) =>
          Number.isInteger(value),
        );
        if (statusValues.length) {
          const unique = Array.from(new Set(statusValues));
          return { ok: false, error: `HTTP ${unique.join(",")}` };
        }

        const netValue = outcomes.find((value) =>
          String(value).startsWith("NET:"),
        );
        return {
          ok: false,
          error: netValue
            ? String(netValue).slice(4)
            : "No response from tab bridge",
        };
      },
      args: [apiPaths, authHeaders],
    });

    return result && result[0] && result[0].result
      ? result[0].result
      : { ok: false, error: "No script result from tab bridge" };
  } catch (error) {
    return {
      ok: false,
      error: String(error && error.message ? error.message : error),
    };
  } finally {
    if (tabId) {
      try {
        await browser.tabs.remove(tabId);
      } catch {
        // Ignore cleanup failures.
      }
    }
  }
}

function waitForTabComplete(tabId, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      browser.tabs.onUpdated.removeListener(handleUpdate);
      reject(new Error("Bridge tab load timeout"));
    }, timeoutMs);

    function handleUpdate(updatedTabId, changeInfo) {
      if (updatedTabId !== tabId || changeInfo.status !== "complete") {
        return;
      }

      clearTimeout(timer);
      browser.tabs.onUpdated.removeListener(handleUpdate);
      resolve();
    }

    browser.tabs.onUpdated.addListener(handleUpdate);
  });
}

async function safeFetch(url, headers, options = {}) {
  try {
    const response = await fetch(url, {
      method: "GET",
      headers,
      cache: "no-store",
      mode: options.mode,
    });

    return { ok: response.ok, status: response.status, networkError: false };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      networkError: true,
      error: String(error && error.message ? error.message : error),
    };
  }
}

function normalizeAbsSettings(rawSettings) {
  const source =
    rawSettings && typeof rawSettings === "object" ? rawSettings : {};
  return {
    enabled: Boolean(source.enabled),
    serverUrl: normalizeServerUrl(
      source.serverUrl || DEFAULT_ABS_SETTINGS.serverUrl,
    ),
    apiToken: typeof source.apiToken === "string" ? source.apiToken.trim() : "",
    publishTitle:
      typeof source.publishTitle === "string" && source.publishTitle.trim()
        ? source.publishTitle.trim()
        : DEFAULT_ABS_SETTINGS.publishTitle,
    libraryId:
      typeof source.libraryId === "string" ? source.libraryId.trim() : "",
    folderId: typeof source.folderId === "string" ? source.folderId.trim() : "",
  };
}

function normalizeServerUrl(value) {
  if (!value || typeof value !== "string") {
    return DEFAULT_ABS_SETTINGS.serverUrl;
  }

  const cleaned = value.trim().replace(/^`+|`+$/g, "");
  const withProtocol = /^https?:\/\//i.test(cleaned)
    ? cleaned
    : `http://${cleaned}`;
  return withProtocol.replace(/\/+$/, "");
}
