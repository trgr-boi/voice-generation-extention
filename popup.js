const HISTORY_KEY = "selectionHistory";
const MP3_HISTORY_KEY = "mp3History";
const AUTO_GENERATE_KEY = "autoGenerate";
const THEME_KEY = "popupTheme";
const ABS_SETTINGS_KEY = "audiobookshelfSettings";
const DEFAULT_ABS_URL = "http://thinkpad-server:13378";

const historyList = document.getElementById("history-list");
const emptyState = document.getElementById("empty");
const mp3List = document.getElementById("mp3-list");
const mp3EmptyState = document.getElementById("mp3-empty");
const downloadCurrentAudioButton = document.getElementById(
  "download-current-audio",
);
const mp3ActionStatus = document.getElementById("mp3-action-status");
const clearAllButton = document.getElementById("clear-all");
const autoGenerateToggle = document.getElementById("auto-generate-toggle");
const themeToggle = document.getElementById("theme-toggle");
const settingsToggle = document.getElementById("settings-toggle");
const settingsPanel = document.getElementById("settings-panel");
const absEnabledToggle = document.getElementById("abs-enabled-toggle");
const absServerUrlInput = document.getElementById("abs-server-url");
const absApiTokenInput = document.getElementById("abs-api-token");
const absPublishTitleInput = document.getElementById("abs-publish-title");
const absTestConnectionButton = document.getElementById("abs-test-connection");
const absConnectionStatus = document.getElementById("abs-connection-status");
const absRefreshDestinationsButton = document.getElementById(
  "abs-refresh-destinations",
);
const absLibrarySelect = document.getElementById("abs-library-select");
const absFolderSelect = document.getElementById("abs-folder-select");

let cachedDestinations = [];

document.addEventListener("DOMContentLoaded", init);

async function init() {
  initializeSettingsMenu();
  await initializeThemeToggle();
  await initializeAutoGenerateToggle();
  await initializeAudiobookshelfSettings();
  await renderHistory();
  await renderMp3History();
  clearAllButton.addEventListener("click", clearAll);
  downloadCurrentAudioButton.addEventListener("click", saveCurrentAudio);
}

function initializeSettingsMenu() {
  settingsToggle.addEventListener("click", () => {
    const isOpen = !settingsPanel.hidden;
    settingsPanel.hidden = isOpen;
    settingsToggle.setAttribute("aria-expanded", String(!isOpen));
  });
}

async function initializeThemeToggle() {
  const result = await browser.storage.local.get(THEME_KEY);
  const theme = result[THEME_KEY] === "dark" ? "dark" : "light";
  applyTheme(theme);
  themeToggle.checked = theme === "dark";

  themeToggle.addEventListener("change", async () => {
    const nextTheme = themeToggle.checked ? "dark" : "light";
    applyTheme(nextTheme);
    await browser.storage.local.set({ [THEME_KEY]: nextTheme });
  });
}

async function initializeAutoGenerateToggle() {
  const result = await browser.storage.local.get(AUTO_GENERATE_KEY);
  const autoGenerate = result[AUTO_GENERATE_KEY] !== false;
  autoGenerateToggle.checked = autoGenerate;

  autoGenerateToggle.addEventListener("change", async () => {
    await browser.storage.local.set({
      [AUTO_GENERATE_KEY]: autoGenerateToggle.checked,
    });
  });
}

async function initializeAudiobookshelfSettings() {
  const result = await browser.storage.local.get(ABS_SETTINGS_KEY);
  const settings = normalizeAbsSettings(result[ABS_SETTINGS_KEY]);

  applyAudiobookshelfSettingsToForm(settings);
  await refreshDestinations({
    selectedLibraryId: settings.libraryId,
    selectedFolderId: settings.folderId,
    silent: true,
    allowBridge: false,
  });

  absEnabledToggle.addEventListener("change", persistAudiobookshelfSettings);
  absServerUrlInput.addEventListener("change", persistAudiobookshelfSettings);
  absApiTokenInput.addEventListener("change", persistAudiobookshelfSettings);
  absPublishTitleInput.addEventListener(
    "change",
    persistAudiobookshelfSettings,
  );
  absServerUrlInput.addEventListener("input", persistAudiobookshelfSettings);
  absApiTokenInput.addEventListener("input", persistAudiobookshelfSettings);
  absPublishTitleInput.addEventListener("input", persistAudiobookshelfSettings);
  absLibrarySelect.addEventListener("change", handleLibraryChange);
  absFolderSelect.addEventListener("change", persistAudiobookshelfSettings);
  absRefreshDestinationsButton.addEventListener("click", () =>
    refreshDestinations({ silent: false }),
  );
  absTestConnectionButton.addEventListener(
    "click",
    testAudiobookshelfConnection,
  );
}

async function persistAudiobookshelfSettings() {
  const settings = getAudiobookshelfFormSettings();

  applyAudiobookshelfSettingsToForm(settings);

  await browser.storage.local.set({ [ABS_SETTINGS_KEY]: settings });
}

async function testAudiobookshelfConnection() {
  await persistAudiobookshelfSettings();
  setConnectionStatus("Testing...", "pending");

  const settings = getAudiobookshelfFormSettings();

  const response = await browser.runtime.sendMessage({
    type: "ABS_TEST_CONNECTION",
    settings,
  });

  if (response && response.ok) {
    setConnectionStatus("Connected", "success");
    return;
  }

  const message = response && response.error ? response.error : "Failed";
  setConnectionStatus(message, "error");
}

async function refreshDestinations(options = {}) {
  const selectedLibraryId =
    options.selectedLibraryId !== undefined
      ? options.selectedLibraryId
      : absLibrarySelect.value;
  const selectedFolderId =
    options.selectedFolderId !== undefined
      ? options.selectedFolderId
      : absFolderSelect.value;
  const silent = Boolean(options.silent);
  const allowBridge = options.allowBridge !== false;

  const settings = getAudiobookshelfFormSettings();

  if (!settings.serverUrl || !settings.apiToken) {
    populateDestinationSelectors([], selectedLibraryId, selectedFolderId);
    if (!silent) {
      setConnectionStatus("Add server URL and token first", "error");
    }
    return;
  }

  if (!silent) {
    setConnectionStatus("Loading destinations...", "pending");
  }

  const response = await browser.runtime.sendMessage({
    type: "ABS_FETCH_DESTINATIONS",
    settings,
    options: { allowBridge },
  });

  if (!response || !response.ok) {
    populateDestinationSelectors([], selectedLibraryId, selectedFolderId);
    const errorMessage = response && response.error ? response.error : "Failed";
    if (!silent) {
      setConnectionStatus(errorMessage, "error");
    }
    return;
  }

  cachedDestinations = Array.isArray(response.libraries)
    ? response.libraries
    : [];
  populateDestinationSelectors(
    cachedDestinations,
    selectedLibraryId,
    selectedFolderId,
  );

  if (!silent) {
    setConnectionStatus("Destinations updated", "success");
  }

  await persistAudiobookshelfSettings();
}

function populateDestinationSelectors(
  libraries,
  selectedLibraryId,
  selectedFolderId,
) {
  populateSelect(absLibrarySelect, "Select library", libraries);

  const effectiveLibraryId = libraries.some(
    (library) => library.id === selectedLibraryId,
  )
    ? selectedLibraryId
    : libraries[0]
      ? libraries[0].id
      : "";

  absLibrarySelect.value = effectiveLibraryId;
  populateFolderSelect(effectiveLibraryId, selectedFolderId);
}

function populateFolderSelect(libraryId, selectedFolderId) {
  const selectedLibrary = cachedDestinations.find(
    (library) => library.id === libraryId,
  );
  const folders =
    selectedLibrary && Array.isArray(selectedLibrary.folders)
      ? selectedLibrary.folders
      : [];

  populateSelect(absFolderSelect, "Select folder", folders);

  const effectiveFolderId = folders.some(
    (folder) => folder.id === selectedFolderId,
  )
    ? selectedFolderId
    : folders[0]
      ? folders[0].id
      : "";

  absFolderSelect.value = effectiveFolderId;
}

async function handleLibraryChange() {
  populateFolderSelect(absLibrarySelect.value, absFolderSelect.value);
  await persistAudiobookshelfSettings();
}

async function renderHistory() {
  const result = await browser.storage.local.get(HISTORY_KEY);
  const history = Array.isArray(result[HISTORY_KEY]) ? result[HISTORY_KEY] : [];

  historyList.innerHTML = "";

  if (!history.length) {
    emptyState.hidden = false;
    clearAllButton.disabled = true;
    return;
  }

  emptyState.hidden = true;
  clearAllButton.disabled = false;

  for (const entry of history) {
    const item = document.createElement("li");
    item.className = "item";

    const text = document.createElement("p");
    text.className = "text text-clamped";
    text.textContent = entry.text;

    const meta = document.createElement("div");
    meta.className = "meta";

    const metaLeft = document.createElement("div");
    metaLeft.className = "meta-left";

    const time = document.createElement("span");
    time.className = "time";
    time.textContent = formatTime(entry.createdAt);

    const removeButton = document.createElement("button");
    removeButton.type = "button";
    removeButton.className = "remove-btn";
    removeButton.textContent = "Remove";
    removeButton.addEventListener("click", () => removeEntry(entry.id));

    const regenerateButton = document.createElement("button");
    regenerateButton.type = "button";
    regenerateButton.className = "regenerate-btn";
    regenerateButton.textContent = "Regenerate";
    regenerateButton.addEventListener("click", () =>
      regenerateEntry(entry.text),
    );

    const itemActions = document.createElement("div");
    itemActions.className = "item-actions";
    itemActions.append(regenerateButton, removeButton);

    metaLeft.append(time);
    meta.append(metaLeft, itemActions);
    item.append(text, meta);
    historyList.append(item);

    setupReadMore(text, metaLeft);
  }
}

async function renderMp3History() {
  const result = await browser.storage.local.get(MP3_HISTORY_KEY);
  const mp3History = Array.isArray(result[MP3_HISTORY_KEY])
    ? result[MP3_HISTORY_KEY]
    : [];

  mp3List.innerHTML = "";

  if (!mp3History.length) {
    mp3EmptyState.hidden = false;
    return;
  }

  mp3EmptyState.hidden = true;

  for (const entry of mp3History) {
    const item = document.createElement("li");
    item.className = "item";

    const text = document.createElement("p");
    text.className = "text";
    text.textContent = entry.filename || "generated.mp3";

    const meta = document.createElement("div");
    meta.className = "meta";

    const metaLeft = document.createElement("div");
    metaLeft.className = "meta-left";

    const time = document.createElement("span");
    time.className = "time";
    time.textContent = formatTime(entry.createdAt);

    const downloadButton = document.createElement("button");
    downloadButton.type = "button";
    downloadButton.className = "download-btn";
    downloadButton.textContent = "Stored";
    downloadButton.disabled = true;

    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "remove-btn";
    deleteButton.textContent = "Delete";
    deleteButton.addEventListener("click", () => deleteMp3Entry(entry.id));

    const itemActions = document.createElement("div");
    itemActions.className = "item-actions";
    const publishButton = document.createElement("button");
    publishButton.type = "button";
    publishButton.className = "publish-btn";
    publishButton.textContent = "Publish";
    publishButton.addEventListener("click", () => publishMp3Entry(entry));

    itemActions.append(downloadButton, publishButton, deleteButton);

    const uploadStatus = document.createElement("span");
    uploadStatus.className = "upload-status";
    uploadStatus.dataset.state = getUploadState(entry.uploadStatus);
    uploadStatus.textContent = getUploadLabel(entry);

    metaLeft.append(time);
    meta.append(metaLeft, itemActions);
    item.append(text, meta, uploadStatus);
    mp3List.append(item);
  }
}

async function publishMp3Entry(entry) {
  if (!entry || !entry.id) {
    return;
  }

  const suggestedEpisodeName = buildEpisodeNameSuggestion(entry);
  const requestedEpisodeName = window.prompt(
    "Episode name",
    suggestedEpisodeName,
  );
  if (requestedEpisodeName === null) {
    setMp3ActionStatus("Publish canceled", "error");
    return;
  }

  const episodeName = requestedEpisodeName.trim();
  if (!episodeName) {
    setMp3ActionStatus("Name cannot be empty", "error");
    return;
  }

  const settings = getAudiobookshelfFormSettings();

  if (!settings.libraryId || !settings.folderId) {
    setMp3ActionStatus("Select a library and folder first", "error");
    return;
  }

  await persistAudiobookshelfSettings();

  setMp3ActionStatus("Publishing...", "pending");

  const response = await browser.runtime.sendMessage({
    type: "ABS_PUBLISH_MP3",
    entryId: entry.id,
    settings,
    episodeName,
  });

  await renderMp3History();

  if (response && response.ok) {
    setMp3ActionStatus("Published", "success");
    return;
  }

  const error = response && response.error ? response.error : "Publish failed";
  setMp3ActionStatus(error, "error");
}

async function removeEntry(entryId) {
  const result = await browser.storage.local.get(HISTORY_KEY);
  const history = Array.isArray(result[HISTORY_KEY]) ? result[HISTORY_KEY] : [];
  const nextHistory = history.filter((entry) => entry.id !== entryId);
  await browser.storage.local.set({ [HISTORY_KEY]: nextHistory });
  await renderHistory();
}

async function clearAll() {
  await browser.storage.local.set({ [HISTORY_KEY]: [] });
  await renderHistory();
}

async function deleteMp3Entry(entryId) {
  const result = await browser.storage.local.get(MP3_HISTORY_KEY);
  const mp3History = Array.isArray(result[MP3_HISTORY_KEY])
    ? result[MP3_HISTORY_KEY]
    : [];
  const nextHistory = mp3History.filter((entry) => entry.id !== entryId);
  await browser.storage.local.set({ [MP3_HISTORY_KEY]: nextHistory });
  await renderMp3History();
}

async function saveCurrentAudio() {
  setMp3ActionStatus("Looking for audio...", "pending");

  const [activeTab] = await browser.tabs.query({
    active: true,
    currentWindow: true,
  });

  if (!activeTab || !activeTab.id) {
    setMp3ActionStatus("No active tab", "error");
    return;
  }

  let response;
  try {
    response = await browser.tabs.sendMessage(activeTab.id, {
      type: "CAPTURE_AND_STORE_CURRENT_MP3",
      filenameHint: buildDefaultMp3Filename(),
    });
  } catch (error) {
    setMp3ActionStatus("Open voice-generator tab first", "error");
    return;
  }

  if (!response || !response.ok) {
    const message =
      response && response.error ? response.error : "No audio found";
    setMp3ActionStatus(message, "error");
    return;
  }

  await renderMp3History();

  const result = await browser.storage.local.get(MP3_HISTORY_KEY);
  const mp3History = Array.isArray(result[MP3_HISTORY_KEY])
    ? result[MP3_HISTORY_KEY]
    : [];
  const latest = mp3History[0];

  if (!latest) {
    setMp3ActionStatus("Captured, but not stored", "error");
    return;
  }

  setMp3ActionStatus("Saved in browser storage", "success");
}

function buildDefaultMp3Filename() {
  const date = new Date().toISOString().slice(0, 10);
  return `${date}-voice.mp3`;
}

async function regenerateEntry(text) {
  if (!text) {
    return;
  }

  await browser.runtime.sendMessage({
    type: "REGENERATE_TEXT",
    text,
  });
  window.close();
}

function formatTime(isoValue) {
  if (!isoValue) {
    return "";
  }

  const date = new Date(isoValue);
  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return date.toLocaleString();
}

function setupReadMore(textElement, metaLeftContainer) {
  requestAnimationFrame(() => {
    const isOverflowing =
      textElement.scrollHeight > textElement.clientHeight + 1;
    if (!isOverflowing) {
      return;
    }

    const readMoreButton = document.createElement("button");
    readMoreButton.type = "button";
    readMoreButton.className = "read-more-btn";
    readMoreButton.textContent = "Read more";

    let expanded = false;
    readMoreButton.addEventListener("click", () => {
      expanded = !expanded;
      textElement.classList.toggle("text-clamped", !expanded);
      textElement.classList.toggle("text-expanded", expanded);
      readMoreButton.textContent = expanded ? "Read less" : "Read more";
    });

    metaLeftContainer.append(readMoreButton);
  });
}

function applyTheme(theme) {
  document.body.dataset.theme = theme;
}

function normalizeAbsSettings(rawSettings) {
  const source =
    rawSettings && typeof rawSettings === "object" ? rawSettings : {};
  const normalizedUrl = normalizeServerUrl(source.serverUrl || DEFAULT_ABS_URL);
  return {
    enabled: Boolean(source.enabled),
    serverUrl: normalizedUrl,
    apiToken: typeof source.apiToken === "string" ? source.apiToken.trim() : "",
    publishTitle:
      typeof source.publishTitle === "string" && source.publishTitle.trim()
        ? source.publishTitle.trim()
        : "voice-generator",
    libraryId:
      typeof source.libraryId === "string" ? source.libraryId.trim() : "",
    folderId: typeof source.folderId === "string" ? source.folderId.trim() : "",
  };
}

function normalizeServerUrl(value) {
  if (!value || typeof value !== "string") {
    return DEFAULT_ABS_URL;
  }

  const cleaned = value.trim().replace(/^`+|`+$/g, "");
  const withProtocol = /^https?:\/\//i.test(cleaned)
    ? cleaned
    : `http://${cleaned}`;
  return withProtocol.replace(/\/+$/, "");
}

function getAudiobookshelfFormSettings() {
  return normalizeAbsSettings({
    enabled: absEnabledToggle.checked,
    serverUrl: absServerUrlInput.value,
    apiToken: absApiTokenInput.value,
    publishTitle: absPublishTitleInput.value,
    libraryId: absLibrarySelect.value,
    folderId: absFolderSelect.value,
  });
}

function applyAudiobookshelfSettingsToForm(settings) {
  absEnabledToggle.checked = Boolean(settings.enabled);
  absServerUrlInput.value = settings.serverUrl;
  absApiTokenInput.value = settings.apiToken;
  absPublishTitleInput.value = settings.publishTitle;
  absLibrarySelect.value = settings.libraryId;
  absFolderSelect.value = settings.folderId;
}

function populateSelect(selectElement, placeholderLabel, entries) {
  selectElement.innerHTML = "";

  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = placeholderLabel;
  selectElement.append(placeholder);

  for (const entry of entries) {
    const option = document.createElement("option");
    option.value = entry.id;
    option.textContent = entry.name;
    selectElement.append(option);
  }
}

function setConnectionStatus(message, state) {
  absConnectionStatus.textContent = message;
  absConnectionStatus.dataset.state = state;
}

function setMp3ActionStatus(message, state) {
  mp3ActionStatus.textContent = message;
  mp3ActionStatus.dataset.state = state;
}

function getUploadState(status) {
  switch (status) {
    case "uploaded":
      return "success";
    case "uploading":
      return "pending";
    case "failed":
      return "error";
    default:
      return "idle";
  }
}

function buildEpisodeNameSuggestion(entry) {
  const filename =
    entry && typeof entry.filename === "string" ? entry.filename.trim() : "";
  if (!filename) {
    return "episode";
  }

  return filename.replace(/\.mp3$/i, "").trim() || "episode";
}

function getUploadLabel(entry) {
  if (!entry || !entry.uploadStatus) {
    return "Not published";
  }

  if (entry.uploadStatus === "uploaded") {
    return "Published";
  }

  if (entry.uploadStatus === "uploading") {
    return "Publishing...";
  }

  if (entry.uploadStatus === "failed") {
    return entry.uploadError
      ? `Publish failed: ${entry.uploadError}`
      : "Publish failed";
  }

  return "Not published";
}
