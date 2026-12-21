/* This Source Code Form is subject to the terms of the Mozilla Public License,
 * v. 2.0. If a copy of the MPL was not distributed with this file, You can
 * obtain one at https://mozilla.org/MPL/2.0/.
 * Copyright (c) 2026 KATR Software Inc. */

"use strict";

const WINDOW_URL = browser.runtime.getURL("ui/window.html");
let windowId = null;

async function openWindow() {
  if (windowId !== null) {
    try {
      await browser.windows.update(windowId, { focused: true });
      return;
    } catch (e) {
      windowId = null;
    }
  }
  const win = await browser.windows.create({
    url: WINDOW_URL,
    type: "popup",
    width: 1220,
    height: 860,
  });
  windowId = win.id;
}

browser.windows.onRemoved.addListener((id) => {
  if (id === windowId) {
    windowId = null;
  }
});

browser.browserAction.onClicked.addListener(openWindow);

browser.menus.create({
  id: "power-filter-now",
  title: "Power Filter Now…",
  contexts: ["tools_menu"],
});
browser.menus.onClicked.addListener((info) => {
  if (info.menuItemId === "power-filter-now") {
    openWindow();
  }
});

// Keep the saved settings pointing at folders that are renamed or moved. A
// folder that is deleted or put in Trash is left as it is, to be reported as
// missing rather than followed.
let updating = Promise.resolve();
browser.powerFilter.onFolderChanged.addListener((change) => {
  if (change.kind !== "moved") {
    return;
  }
  updating = updating
    .then(async () => {
      const { config } = await browser.storage.local.get("config");
      if (config && remapFolders(config, change.from, change.to)) {
        await browser.storage.local.set({ config });
      }
    })
    .catch((e) => console.error("Power Filter:", e));
});

// The automatic triggers live in the experiment; keep it in step with what is saved.
async function applyConfig() {
  const { config, accepted } = await browser.storage.local.get(["config", "accepted"]);
  // Nothing runs on its own until the disclaimer has been accepted.
  if (config && accepted?.version >= DISCLAIMER_VERSION) {
    await browser.powerFilter.configure(migrate(config));
  }
}
browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && (changes.config || changes.accepted)) {
    applyConfig();
  }
});
applyConfig();
