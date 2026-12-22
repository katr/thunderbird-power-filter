/* This Source Code Form is subject to the terms of the Mozilla Public License,
 * v. 2.0. If a copy of the MPL was not distributed with this file, You can
 * obtain one at https://mozilla.org/MPL/2.0/.
 * Copyright (c) 2026 KATR Software Inc. */

"use strict";
var harness = class extends ExtensionCommon.ExtensionAPI {
  getAPI() {
    const { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
    const { MailUtils } = ChromeUtils.importESModule("resource:///modules/MailUtils.sys.mjs");
    const { MessageArchiver } = ChromeUtils.importESModule("resource:///modules/MessageArchiver.sys.mjs");
    const OUT = OUTPATH;
    const F = (uri) => MailUtils.getExistingFolder(uri);
    const api = {
      async log(line) { await IOUtils.writeUTF8(OUT, line + "\n", { mode: "appendOrCreate" }); },
      async makeFolder(parent, name) {
        const p = F(parent); if (!p.getChildNamed(name)) p.createSubfolder(name, null);
        return p.getChildNamed(name).URI;
      },
      async add(uri, raw, props) {
        const f = F(uri).QueryInterface(Ci.nsIMsgLocalMailFolder);
        const h = f.addMessage(raw);
        if (props.read !== undefined) h.markRead(props.read);
        if (props.priority) h.priority = props.priority;
        if (props.tag) f.addKeywordsToMessages([h], props.tag);
      },
      async state(uri) {
        return [...F(uri).messages].map((h) => ({ s: h.mime2DecodedSubject, read: h.isRead,
          star: h.isFlagged, pri: h.priority, kw: h.getStringProperty("keywords"),
          junk: h.getStringProperty("junkscore") }));
      },
      async empty(uri) { const f = F(uri); const m = [...f.messages]; if (m.length) f.deleteMessages(m, null, true, false, null, false); },
      async getNewMail() {
        const s = MailServices.accounts.getAccount("account2").incomingServer;
        s.password = "x";
        MailServices.pop3.GetNewMail(null, null, s.rootFolder.getChildNamed("Inbox"), s);
      },
      async archive(uri) { new MessageArchiver().archiveMessages([...F(uri).messages]); },
      async snapshot(path) {
        const w = [...Services.wm.getEnumerator(null)].find((w) => w.document.getElementById("tabmail") === null
          && w.document.querySelector("browser")?.currentURI?.spec.includes("window.html")) ;
        const all = [...Services.wm.getEnumerator(null)];
        for (const win of all) {
          for (const b of win.document.querySelectorAll("browser")) {
            if (b.currentURI?.spec.includes("ui/window.html")) {
              const snap = await b.browsingContext.currentWindowGlobal.drawSnapshot(null, 1, "white");
              const c = win.document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
              c.width = snap.width; c.height = snap.height; c.getContext("2d").drawImage(snap, 0, 0);
              const blob = await new Promise((r) => c.toBlob(r));
              await IOUtils.write(path, new Uint8Array(await blob.arrayBuffer()));
              return `${snap.width}x${snap.height}`;
            }
          }
        }
        return "no window";
      },
      async renameFolder(uri, name) { F(uri).rename(name, null); },
      async moveFolder(uri, parent) { MailServices.copy.copyFolder(F(uri), F(parent), true, null, null); },
      async removeFolder(uri) { const f = F(uri); f.parent.propagateDelete(f, true); },
      async trashUri(root) { return F(root).getFolderWithFlags(Ci.nsMsgFolderFlags.Trash).URI; },
      async history() { return IOUtils.readJSON(PathUtils.join(PathUtils.profileDir, "power-filter-history.json")); },
      // Tries to close the newest add-on window the way a person would.
      async closeAttempt(how) {
        if (how === "quit") {
          const cancel = Cc["@mozilla.org/supports-PRBool;1"].createInstance(Ci.nsISupportsPRBool);
          Services.obs.notifyObservers(cancel, "quit-application-requested", null);
          return cancel.data;
        }
        const win = [...Services.wm.getEnumerator(null)].filter((w) => [...w.document.querySelectorAll("browser")]
          .some((b) => b.currentURI?.spec.includes("ui/window.html"))).pop();
        if (how === "ctrlw") {
          win.tryToClose();
          return !win.closed;
        }
        const event = new win.Event("close", { cancelable: true });
        win.dispatchEvent(event);
        return event.defaultPrevented;
      },
      async quit() { Services.startup.quit(Ci.nsIAppStartup.eForceQuit); },
    };
    const wrapAll = {};
    for (const [n, fn] of Object.entries(api)) {
      wrapAll[n] = async (...a) => { try { return await fn.apply(api, a); } catch (e) {
        await IOUtils.writeUTF8(OUT, `HARNESS ${n}: ${e} ${e.stack}\n`, { mode: "appendOrCreate" }); throw e; } };
    }
    return { harness: wrapAll };
  }
};
