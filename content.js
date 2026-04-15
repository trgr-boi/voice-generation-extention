const AUTO_GENERATE_KEY = "autoGenerate";
const PENDING_PAYLOAD_KEYS = ["pendingText", "pendingFilename", "requestId"];
const MESSAGE_TYPES = {
  podcastPayload: "PODCAST_PAYLOAD",
  captureAndStoreCurrentMp3: "CAPTURE_AND_STORE_CURRENT_MP3",
  storeGeneratedMp3: "STORE_GENERATED_MP3",
};

class Mp3GenerationAgent {
  constructor({
    domAutomation = new DomAutomationService(),
    mp3Capture = new Mp3CaptureService(),
  } = {}) {
    this.lastHandledRequestId = null;
    this.domAutomation = domAutomation;
    this.mp3Capture = mp3Capture;
  }

  handleMessage(message) {
    if (!message || !message.type) {
      return;
    }

    if (message.type === MESSAGE_TYPES.podcastPayload && message.payload) {
      this.processPayload(message.payload).catch((error) => {
        console.error("Failed to process payload message:", error);
      });
      return;
    }

    if (message.type === MESSAGE_TYPES.captureAndStoreCurrentMp3) {
      return this.mp3Capture.captureGeneratedMp3(message.filenameHint).then(
        (found) => {
          if (!found) {
            return { ok: false, error: "No downloadable MP3 found" };
          }

          return { ok: true };
        },
        (error) => ({
          ok: false,
          error: String(error && error.message ? error.message : error),
        }),
      );
    }

    return;
  }

  async bootstrapFromStorage() {
    const payload = await browser.storage.local.get(PENDING_PAYLOAD_KEYS);

    if (!payload.pendingText) {
      return;
    }

    await this.processPayload(payload);
  }

  async processPayload(payload) {
    if (!payload || !payload.pendingText) {
      return;
    }

    if (payload.requestId && payload.requestId === this.lastHandledRequestId) {
      return;
    }

    const inputField = await this.domAutomation.waitForInputField(20000);
    if (!inputField) {
      console.error("No suitable text input field was found.");
      return;
    }

    this.domAutomation.setInputValue(inputField, payload.pendingText);

    const setting = await browser.storage.local.get(AUTO_GENERATE_KEY);
    const autoGenerate = setting[AUTO_GENERATE_KEY] !== false;

    if (!autoGenerate) {
      this.lastHandledRequestId = payload.requestId || "done";
      await browser.storage.local.remove(PENDING_PAYLOAD_KEYS);
      return;
    }

    const generateButton =
      await this.domAutomation.waitForGenerateButton(20000);
    if (!generateButton) {
      console.error("Generate button not found.");
      return;
    }

    await this.domAutomation.clickWhenEnabled(generateButton, 15000);
    await this.domAutomation.wait(1200);

    const downloadButton =
      await this.domAutomation.waitForDownloadButton(30000);
    if (!downloadButton) {
      console.error("Download button not found.");
      return;
    }

    if (payload.pendingFilename) {
      this.domAutomation.applyFilenameHint(payload.pendingFilename);
    }

    const mp3Promise = this.mp3Capture.captureGeneratedMp3(
      payload.pendingFilename,
    );
    downloadButton.click();

    try {
      await mp3Promise;
    } catch (error) {
      console.error("Failed to capture generated MP3:", error);
    }

    this.lastHandledRequestId = payload.requestId || "done";
    await browser.storage.local.remove(PENDING_PAYLOAD_KEYS);
  }
}

class DomAutomationService {
  setInputValue(inputField, text) {
    return setInputValue(inputField, text);
  }

  waitForInputField(timeoutMs) {
    return waitForInputField(timeoutMs);
  }

  waitForDownloadButton(timeoutMs) {
    return waitForDownloadButton(timeoutMs);
  }

  waitForGenerateButton(timeoutMs) {
    return waitForGenerateButton(timeoutMs);
  }

  clickWhenEnabled(button, timeoutMs) {
    return clickWhenEnabled(button, timeoutMs);
  }

  applyFilenameHint(filename) {
    return applyFilenameHint(filename);
  }

  wait(ms) {
    return wait(ms);
  }
}

class Mp3CaptureService {
  async captureGeneratedMp3(filenameHint) {
    return captureGeneratedMp3(filenameHint);
  }
}

const mp3GenerationAgent = new Mp3GenerationAgent();

browser.runtime.onMessage.addListener((message) =>
  mp3GenerationAgent.handleMessage(message),
);

mp3GenerationAgent.bootstrapFromStorage().catch((error) => {
  console.error("Failed to bootstrap payload from storage:", error);
});

function setInputValue(inputField, text) {
  inputField.focus();

  const tagName = (inputField.tagName || "").toLowerCase();
  if (inputField.isContentEditable) {
    inputField.textContent = text;
  } else if (tagName === "textarea" || tagName === "input") {
    const prototype =
      tagName === "textarea"
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(prototype, "value");
    if (descriptor && descriptor.set) {
      descriptor.set.call(inputField, text);
    } else {
      inputField.value = text;
    }
  } else {
    inputField.value = text;
  }

  inputField.dispatchEvent(new Event("input", { bubbles: true }));
  inputField.dispatchEvent(new Event("change", { bubbles: true }));
  inputField.dispatchEvent(new Event("blur", { bubbles: true }));
}

function waitForInputField(timeoutMs = 15000) {
  const selectors = [
    "#text",
    "textarea#text",
    "textarea[name='text']",
    "textarea[placeholder*='text' i]",
    "textarea[placeholder*='script' i]",
    "textarea",
    "[contenteditable='true']",
  ];

  const pickBest = () => {
    let best = null;
    for (const selector of selectors) {
      const candidates = queryAllDeep(selector);
      for (const candidate of candidates) {
        if (!isVisible(candidate)) {
          continue;
        }

        if (
          !best ||
          scoreInputCandidate(candidate) > scoreInputCandidate(best)
        ) {
          best = candidate;
        }
      }

      if (best) {
        return best;
      }
    }

    return null;
  };

  return waitForFirstMatch(pickBest, timeoutMs);
}

function waitForDownloadButton(timeoutMs = 15000) {
  const candidateSelector = [
    "button#download",
    "button[data-action='download']",
    "button[type='submit']",
  ].join(",");

  const bySelector = document.querySelector(candidateSelector);
  if (bySelector) {
    return Promise.resolve(bySelector);
  }

  const byText = findButtonByText("download");
  if (byText) {
    return Promise.resolve(byText);
  }

  return waitForFirstMatch(() => {
    const selectorButton = document.querySelector(candidateSelector);
    if (selectorButton) {
      return selectorButton;
    }

    return findButtonByText("download");
  }, timeoutMs);
}

function waitForGenerateButton(timeoutMs = 15000) {
  const candidateSelector = [
    "button[class*='bg-blue-600']",
    "button[class*='rounded-full']",
    "button[type='submit']",
  ].join(",");

  const byText = findButtonByText("generate", true);
  if (byText) {
    return Promise.resolve(byText);
  }

  const selectorMatches = queryAllDeep(candidateSelector);
  const bySelector = selectorMatches.find((button) =>
    (button.textContent || "").trim().toLowerCase().includes("generate"),
  );
  if (bySelector) {
    return Promise.resolve(bySelector);
  }

  return waitForFirstMatch(() => {
    const exactTextButton = findButtonByText("generate", true);
    if (exactTextButton) {
      return exactTextButton;
    }

    return queryAllDeep(candidateSelector).find((button) =>
      (button.textContent || "").trim().toLowerCase().includes("generate"),
    );
  }, timeoutMs);
}

function waitForFirstMatch(pickMatch, timeoutMs) {
  const existing = pickMatch();
  if (existing) {
    return Promise.resolve(existing);
  }

  return new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      const found = pickMatch();
      if (found) {
        observer.disconnect();
        resolve(found);
      }
    });

    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
    });

    setTimeout(() => {
      observer.disconnect();
      resolve(null);
    }, timeoutMs);
  });
}

function findButtonByText(expectedText, exact = false) {
  const buttons = queryAllDeep("button");
  const normalizedExpected = expectedText.toLowerCase();

  if (exact) {
    return (
      buttons.find(
        (button) =>
          (button.textContent || "").trim().toLowerCase() ===
          normalizedExpected,
      ) || null
    );
  }

  return (
    buttons.find((button) =>
      (button.textContent || "")
        .trim()
        .toLowerCase()
        .includes(normalizedExpected),
    ) || null
  );
}

async function clickWhenEnabled(button, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (!button.disabled && isVisible(button)) {
      button.click();
      return;
    }

    await wait(200);
  }

  button.click();
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function queryAllDeep(selector, root = document) {
  const results = [];
  const visited = new Set();

  function search(nodeRoot) {
    if (!nodeRoot || visited.has(nodeRoot)) {
      return;
    }
    visited.add(nodeRoot);

    let found = [];
    try {
      found = Array.from(nodeRoot.querySelectorAll(selector));
    } catch {
      found = [];
    }

    for (const item of found) {
      results.push(item);
    }

    const all = Array.from(nodeRoot.querySelectorAll("*"));
    for (const element of all) {
      if (element.shadowRoot) {
        search(element.shadowRoot);
      }
    }
  }

  search(root);
  return results;
}

function isVisible(element) {
  if (!element || !(element instanceof Element)) {
    return false;
  }

  const style = window.getComputedStyle(element);
  if (style.display === "none" || style.visibility === "hidden") {
    return false;
  }

  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function scoreInputCandidate(element) {
  let score = 0;
  const id = (element.id || "").toLowerCase();
  const name = (element.getAttribute("name") || "").toLowerCase();
  const placeholder = (element.getAttribute("placeholder") || "").toLowerCase();

  if (id === "text") {
    score += 100;
  }
  if (name.includes("text") || name.includes("script")) {
    score += 30;
  }
  if (placeholder.includes("text") || placeholder.includes("script")) {
    score += 20;
  }
  if ((element.tagName || "").toLowerCase() === "textarea") {
    score += 10;
  }
  if (element.isContentEditable) {
    score += 5;
  }

  return score;
}

function applyFilenameHint(filename) {
  const applyToAnchors = () => {
    const links = Array.from(document.querySelectorAll("a[href]"));
    for (const link of links) {
      const href = (link.getAttribute("href") || "").toLowerCase();
      if (href.includes(".mp3") || href.startsWith("blob:")) {
        link.setAttribute("download", filename);
      }
    }
  };

  applyToAnchors();

  const observer = new MutationObserver(() => {
    applyToAnchors();
  });

  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
  });

  setTimeout(() => observer.disconnect(), 10000);
}

async function captureGeneratedMp3(filenameHint) {
  const candidates = await waitForMp3Candidates(15000);
  if (!candidates.length) {
    return false;
  }

  const preferred =
    candidates.find((value) => value.toLowerCase().includes(".mp3")) ||
    candidates[0];

  const payload = {
    filename: filenameHint || inferFilenameFromUrl(preferred),
  };

  if (preferred.startsWith("blob:")) {
    payload.dataUrl = await blobUrlToDataUrl(preferred);
  } else {
    payload.sourceUrl = preferred;
  }

  await browser.runtime.sendMessage({
    type: MESSAGE_TYPES.storeGeneratedMp3,
    entry: payload,
  });

  return true;
}

function waitForMp3Candidates(timeoutMs) {
  const pick = () => collectMp3Candidates();
  return waitForMatches(pick, timeoutMs);
}

function waitForMatches(pickMatches, timeoutMs) {
  const existing = pickMatches();
  if (existing.length) {
    return Promise.resolve(existing);
  }

  return new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      const found = pickMatches();
      if (found.length) {
        observer.disconnect();
        resolve(found);
      }
    });

    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
    });

    setTimeout(() => {
      observer.disconnect();
      resolve([]);
    }, timeoutMs);
  });
}

function collectMp3Candidates() {
  const urls = new Set();

  const anchorLinks = queryAllDeep("a[href]");
  for (const link of anchorLinks) {
    const href = link.getAttribute("href") || "";
    if (!href) {
      continue;
    }

    const normalized = href.trim();
    if (!normalized) {
      continue;
    }

    if (normalized.startsWith("blob:")) {
      urls.add(normalized);
      continue;
    }

    if (normalized.toLowerCase().includes(".mp3")) {
      try {
        urls.add(new URL(normalized, window.location.href).toString());
      } catch {
        urls.add(normalized);
      }
    }
  }

  const audioNodes = queryAllDeep("audio[src], source[src]");
  for (const node of audioNodes) {
    const src = (node.getAttribute("src") || "").trim();
    if (!src) {
      continue;
    }

    if (src.startsWith("blob:")) {
      urls.add(src);
      continue;
    }

    if (src.toLowerCase().includes(".mp3")) {
      try {
        urls.add(new URL(src, window.location.href).toString());
      } catch {
        urls.add(src);
      }
    }
  }

  return Array.from(urls);
}

function inferFilenameFromUrl(url) {
  const fallback = `voice-${new Date().toISOString().slice(0, 10)}.mp3`;
  if (!url || typeof url !== "string") {
    return fallback;
  }

  if (url.startsWith("blob:")) {
    return fallback;
  }

  try {
    const parsed = new URL(url, window.location.href);
    const pathname = parsed.pathname || "";
    const lastSegment = pathname.split("/").filter(Boolean).pop() || "";
    if (!lastSegment) {
      return fallback;
    }

    return decodeURIComponent(lastSegment);
  } catch {
    return fallback;
  }
}

function blobUrlToDataUrl(blobUrl) {
  return fetch(blobUrl)
    .then((response) => response.blob())
    .then(
      (blob) =>
        new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ""));
          reader.onerror = () => reject(new Error("Failed to read MP3 blob"));
          reader.readAsDataURL(blob);
        }),
    );
}
