/* This Source Code Form is subject to the terms of the Mozilla Public License,
 * v. 2.0. If a copy of the MPL was not distributed with this file, You can
 * obtain one at https://mozilla.org/MPL/2.0/.
 * Copyright (c) 2026 KATR Software Inc. */

"use strict";
const H = browser.harness, raw = browser.powerFilter;
const P = Object.assign({}, { getFolders: () => raw.getFolders(), readLog: () => raw.readLog(), clearLog: () => raw.clearLog(), openLog: () => raw.openLog(),
  run: (c) => raw.run(migrate(c)), configure: (c) => raw.configure(migrate(c)) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = async (name, ok, extra = "") => { if (!ok) fails++; await H.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`); };
const msg = (s, o = {}) => `From: ${o.from || "alice@example.com"}\r\nTo: ${o.to || "me@test.local"}\r\nSubject: ${s}\r\nMessage-ID: <${s}@t>\r\nDate: ${o.date || new Date().toUTCString()}\r\n${o.extra || ""}\r\n${o.body || "plain body"}\r\n\r\n`;
const cfg = (over = {}) => Object.assign({ folders: [], matchMode: "any", terms: [], actions: [{ type: "star", value: "" }],
  which: { mode: "all", days: 30 }, triggers: { manual: true, newMail: false, newMailTiming: "before", archive: false, sent: false, periodic: false, periodMinutes: 1 },
  debug: { log: true, preview: false } }, over);
const trig = (o) => Object.assign(cfg().triggers, o);
const T = (attrib, op, value, header = "") => ({ attrib, op, value, header });

async function main() {
  const folders = await P.getFolders();
  await H.log(JSON.stringify(folders.map((a) => [a.name, a.folders.map((f) => f.name)])));
  const local = "mailbox://nobody@Local%20Folders";
  const inbox = "mailbox://me@127.0.0.1/Inbox";
  const src = await H.makeFolder(local, "Src"), dst = await H.makeFolder(local, "Bulk");

  const seed = async () => {
    await H.empty(src); await H.empty(dst);
    await H.add(src, msg("linked", { from: "x@newsletter.com" }), { read: false });
    await H.add(src, msg("old", { date: "Wed, 1 Jan 2025 10:00:00 +0000", body: "needle here" }), { read: true });
    await H.add(src, msg("hdr", { extra: "List-Id: my-list\r\n", to: "bob@example.org" }), { read: false, priority: 6, tag: "$label1" });
    await H.add(src, msg("big", { body: "x".repeat(60000) }), { read: false });
  };
  await seed();
  const expect = async (name, terms, want, mode = "any", which) => {
    const r = await P.run(cfg({ folders: [src], terms, matchMode: mode, debug: { log: true, preview: true }, which: which || { mode: "all" } }));
    const log = await P.readLog();
    const block = log.split(": " + r.matched + " message(s) matched").pop();
    const got = ["linked", "old", "hdr", "big"].filter((s) => block.includes("| " + s + "\r"));
    await check(name, !r.errors.length && r.matched === want.length && want.every((w) => got.includes(w)), `got=${got} n=${r.matched} ${r.errors}`);
    await P.clearLog();
  };
  await expect("from contains", [T("from", "contains", "newsletter.com")], ["linked"]);
  await expect("from doesn't contain", [T("from", "notContains", "newsletter")], ["old", "hdr", "big"]);
  await expect("any of two", [T("from", "contains", "newsletter"), T("subject", "is", "old")], ["linked", "old"]);
  await expect("all of two", [T("from", "contains", "alice"), T("subject", "beginsWith", "ol")], ["old"], "all");
  await expect("match all", [], ["linked", "old", "hdr", "big"], "everything");
  await expect("body", [T("body", "contains", "needle")], ["old"]);
  await expect("custom header", [T("custom", "contains", "my-list", "List-Id")], ["hdr"]);
  await expect("to", [T("to", "contains", "bob@")], ["hdr"]);
  await expect("to or cc ends", [T("toOrCc", "endsWith", "example.org")], ["hdr"]);
  await expect("all addresses", [T("allAddresses", "contains", "newsletter")], ["linked"]);
  await expect("date before", [T("date", "before", "2025-06-01")], ["old"]);
  await expect("age greater", [T("age", "greater", "100")], ["old"]);
  await expect("size greater", [T("size", "greater", "40")], ["big"]);
  await expect("priority is", [T("priority", "is", "6")], ["hdr"]);
  await expect("status read", [T("status", "is", "1")], ["old"]);
  await expect("tag contains", [T("tags", "contains", "$label1")], ["hdr"]);
  await expect("which unread", [], ["linked", "hdr", "big"], "everything", { mode: "unread" });
  await expect("which older", [], ["old"], "everything", { mode: "older", days: 100 });
  await expect("which newer", [], ["linked", "hdr", "big"], "everything", { mode: "newer", days: 100 });

  const one = [T("subject", "is", "linked")];
  const act = async (actions) => { await seed(); const r = await P.run(cfg({ folders: [src], terms: one, actions })); await sleep(1500);
    return { r, s: await H.state(src), d: await H.state(dst), find: null }; };
  let x = await act([{ type: "markRead" }, { type: "star" }, { type: "priority", value: "5" }, { type: "tag", value: "$label2" }, { type: "junk", value: "100" }]);
  const l = x.s.find((m) => m.s === "linked"), o = x.s.find((m) => m.s === "big");
  await check("read/star/priority/tag/junk", l.read && l.star && l.pri === 5 && l.kw.includes("$label2") && l.junk === "100" && !o.star, JSON.stringify(l) + x.r.errors);
  x = await act([{ type: "copy", value: dst }]);
  await check("copy", x.s.length === 4 && x.d.length === 1, `${x.s.length}/${x.d.length} ${x.r.errors}`);
  x = await act([{ type: "move", value: dst }]);
  await check("move", x.s.length === 3 && x.d.length === 1 && x.d[0].s === "linked", `${x.s.length}/${x.d.length} ${x.r.errors}`);
  x = await act([{ type: "delete" }]);
  await check("delete", x.s.length === 3, `${x.s.length} ${x.r.errors}`);
  for (const t of ["markUnread", "watchThread", "ignoreThread", "ignoreSubthread", "stop", "popDelete", "popFetch"]) {
    x = await act([{ type: t }]);
    await check("no error: " + t, !x.r.errors.length, String(x.r.errors));
  }
  x = await act([{ type: "forward", value: "fwd@test.local" }]);
  await sleep(4000);
  await check("forward requested", !x.r.errors.length, String(x.r.errors));

  await seed();
  let r = await P.run(cfg({ folders: [src], matchMode: "everything", actions: [{ type: "delete" }], debug: { log: false, preview: true } }));
  await check("preview changes nothing", r.matched === 4 && (await H.state(src)).length === 4);
  await check("preview logged", (await P.readLog()).includes("WOULD Delete"));

  // New mail through a real POP3 download, both timings.
  for (const timing of ["before", "after"]) {
    await H.empty(dst); await H.empty(inbox);
    await P.configure(cfg({ folders: [inbox], terms: [T("from", "contains", "newsletter")], actions: [{ type: "move", value: dst }],
      triggers: trig({ newMail: true, newMailTiming: timing }) }));
    await H.log("WANTPOP " + timing); await sleep(1500);
    await H.getNewMail(); await sleep(7000);
    await check("new mail " + timing, (await H.state(dst)).length === 1, `inbox=${(await H.state(inbox)).length} dst=${(await H.state(dst)).length}`);
    await H.log("RESETPOP " + timing); await sleep(1500);
  }

  await H.empty(src); await H.empty(dst);
  await H.add(src, msg("arch-me"), { read: false });
  await P.configure(cfg({ folders: [src], matchMode: "everything", actions: [{ type: "star" }], triggers: trig({ archive: true }) }));
  await H.archive(src); await sleep(4000);
  const log1 = await P.readLog();
  await check("archive trigger", log1.includes("[archive]") && (await H.state(src)).length === 0, "");

  await H.empty(src); await H.add(src, msg("periodic-me"), { read: false });
  await P.configure(cfg({ folders: [src], matchMode: "everything", triggers: trig({ periodic: true, periodMinutes: 1 }) }));
  await sleep(75000);
  await check("periodic trigger", (await H.state(src))[0].star);

  await H.empty(src); await H.add(src, msg("fwd-once"), { read: false });
  await P.clearLog();
  await P.configure(cfg({ folders: [src], matchMode: "everything", actions: [{ type: "forward", value: "once@test.local" }], triggers: trig({ periodic: true, periodMinutes: 1 }) }));
  await P.configure(cfg({ folders: [src], matchMode: "everything", actions: [{ type: "forward", value: "once@test.local" }], triggers: trig({ periodic: false }) }));
  await P.configure(cfg({ folders: [src], matchMode: "everything", actions: [{ type: "forward", value: "once@test.local" }], triggers: trig({ periodic: true, periodMinutes: 1 }) }));
  await sleep(128000);
  const runs = (await P.readLog()).match(/\[periodic\].*?: \d+ message/g) || [];
  await check("periodic forwards only once", runs.length === 2 && runs[0].endsWith("1 message") && runs[1].endsWith("0 message"), JSON.stringify(runs));
  await P.configure(cfg());

  await H.empty(src); await H.add(src, msg("self"), { read: false });
  const self = await P.run(cfg({ folders: [src], matchMode: "everything", actions: [{ type: "copy", value: src }] }));
  await sleep(1500);
  await check("copy onto itself does nothing", self.matched === 0 && (await H.state(src)).length === 1);

  const ident = (await browser.accounts.list()).find((a) => a.identities.length && a.type === "pop3").identities[0];
  const sent = await H.makeFolder(local, "Sent");
  await P.configure(cfg({ folders: ["mailbox://me@127.0.0.1/Sent", sent], matchMode: "everything", triggers: trig({ sent: true }) }));
  const tab = await browser.compose.beginNew({ identityId: ident.id, to: "you@test.local", subject: "send-me", plainTextBody: "hi", isPlainText: true });
  await browser.compose.sendMessage(tab.id, { mode: "sendNow" }); await sleep(5000);
  await check("after-send trigger", (await P.readLog()).includes("[sent]"));

  // Per-rule actions.
  await P.configure(cfg());
  const fin = await H.makeFolder(local, "Financial");
  const reset = async () => { await H.empty(src); await H.empty(dst); await H.empty(fin);
    for (const [s, from] of [["b1", "x@newsletter.com"], ["b2", "y@shop-a.com"], ["f1", "a@mybank.com"], ["f2", "statements@mybank.com"], ["keep", "friend@example.com"]]) await H.add(src, msg(s, { from }), { read: false }); };
  const subjects = async (u) => (await H.state(u)).map((m) => m.s).sort().join(",");
  const R = (conditions, actions) => ({ conditions, actions });
  const move = (value) => ({ type: "move", value }), star = { type: "star", value: "" };
  const rules = (list, over = {}) => Object.assign(cfg({ folders: [src] }), { rules: list }, over);
  const bank = [
    R([T("from", "contains", "newsletter")], [move(dst)]),
    R([T("from", "contains", "mybank"), T("subject", "is", "f2")], [star, move(fin)]),
    R([T("from", "contains", "shop-a")], [move(dst)]),
    R([T("from", "contains", "mybank")], [move(fin)]),
    R([T("any", "", "")], [{ type: "markRead", value: "" }]),
  ];
  await reset();
  let p = await raw.run(rules(bank, { debug: { log: true, preview: true } }));
  await check("rules preview changes nothing", p.matched === 5 && (await subjects(src)) === "b1,b2,f1,f2,keep", `n=${p.matched} ${p.errors}`);
  p = await raw.run(rules(bank)); await sleep(1500);
  await check("each rule to its own folder", (await subjects(dst)) === "b1,b2" && (await subjects(fin)) === "f1,f2" && (await subjects(src)) === "keep", `bulk=${await subjects(dst)} fin=${await subjects(fin)} src=${await subjects(src)} ${p.errors}`);
  const f = await H.state(fin);
  await check("and-condition plus two actions", f.find((m) => m.s === "f2").star && !f.find((m) => m.s === "f1").star);
  await check("moved mail skips later rules; rest reaches them", !f.find((m) => m.s === "f1").read && (await H.state(src))[0].read);
  await reset();
  p = await raw.run(rules([R([T("from", "contains", "mybank")], [star]), R([T("from", "contains", "mybank")], [star, move(fin)])])); await sleep(1500);
  await check("non-moving rule falls through", (await subjects(fin)) === "f1,f2" && (await H.state(fin)).every((m) => m.star), `${await subjects(fin)} ${p.errors}`);
  p = await raw.run(rules([R([T("from", "contains", "mybank")], [move(fin)]), R([T("any", "", "")], [{ type: "delete", value: "" }])], { folders: [fin] })); await sleep(1500);
  await check("mail already in its destination is left there", (await subjects(fin)) === "f1,f2", await subjects(fin));

  // Nothing runs on its own until the disclaimer has been accepted.
  await browser.storage.local.clear();
  await H.empty(src); await H.add(src, msg("gate-me"), { read: false });
  await browser.storage.local.set({ config: cfg({ folders: [src], matchMode: "everything", triggers: trig({ periodic: true, periodMinutes: 1 }) }) });
  await sleep(70000);
  await check("no automatic run before acceptance", !(await H.state(src))[0].star);
  await browser.storage.local.set({ accepted: { version: DISCLAIMER_VERSION } });
  await sleep(70000);
  await check("automatic run starts after acceptance", (await H.state(src))[0].star);
  await P.configure(cfg());

  // The window itself: render, edit, Save, Revert.
  await browser.storage.local.clear();
  await browser.storage.local.set({ config: cfg({ folders: [src], terms: ["newsletter.com", "shop-a.com", "shop-b.com"].map((v) => T("from", "contains", v)), actions: [{ type: "move", value: dst }], debug: { log: false, preview: false } }) });
  await browser.windows.create({ url: browser.runtime.getURL("ui/window.html"), type: "popup", width: 960, height: 860 });
  await sleep(3000);
  const view = browser.extension.getViews().find((v) => v.location.href.includes("window.html"));
  const $0 = (s) => view.document.querySelector(s);
  await check("disclaimer shown on first use", $0("#disclaimerDialog").open && !$0("#disclaimerAccept").hidden);
  $0("#disclaimerDialog").dispatchEvent(new Event("cancel", { cancelable: true }));
  await check("disclaimer stays until answered", $0("#disclaimerDialog").open);
  $0("#acceptDisclaimer").click(); await sleep(800);
  await check("accepting is stored", !$0("#disclaimerDialog").open && (await browser.storage.local.get("accepted")).accepted.version === DISCLAIMER_VERSION);
  const $ = (s) => view.document.querySelector(s);
  await check("window loads clean", $("#save").disabled && $("#rules").children.length === 3 && $("#folders").querySelectorAll("input").length > 5);
  await H.log("snapshot " + (await H.snapshot(SHOT)));
  await check("old config upgraded in window", view.document.querySelectorAll("#rules .rule").length === 3);
  {
    const box = view.document.querySelector('#rules .rule .row > .part:nth-child(2) .value input[type="text"]');
    box.dispatchEvent(new view.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await sleep(500);
    const rules = view.document.querySelectorAll("#rules .rule");
    await check("Enter in a condition adds a rule and focuses it", rules.length === 4 && rules[1].contains(view.document.activeElement), String(rules.length));
    $("#revert").click(); await sleep(2000);
    await check("revert after Enter test", view.document.querySelectorAll("#rules .rule").length === 3);
  }
  {
    const texts = () => [...view.document.querySelectorAll('#rules .rule .row:first-child > .part:nth-child(2) .value input[type="text"]')];
    const type = (values) => texts().forEach((box, i) => { box.value = values[i]; box.dispatchEvent(new view.Event("input")); });
    const sortBy = async (by) => { $("#sortBy").value = by; $("#sort").click(); await sleep(300); return texts().map((b) => b.value).join(); };
    for (const by of ["text", "field", "destination"]) {
      type(["zed", "Alpha", "mid"]);
      const got = await sortBy(by);
      await check("sort by " + by, got === "Alpha,mid,zed" && !$("#save").disabled && /sorted/.test($("#status").textContent), got);
    }
    await sortBy("text");
    await check("sort says when nothing moves", /already/.test($("#status").textContent), $("#status").textContent);
    $("#revert").click(); await sleep(2000);
    await check("revert after sort", view.document.querySelectorAll("#rules .rule").length === 3 && view.document.querySelector("#save").disabled);
  }
  await P.openLog(); await check("open log call", true); await H.log("NOTEPAD"); await sleep(3000);
  const before = JSON.stringify(await browser.storage.local.get("config"));
  $("#tNewMail").click(); await sleep(500);
  await check("edit not persisted", JSON.stringify(await browser.storage.local.get("config")) === before && !$("#save").disabled);
  $("#save").click(); await sleep(800);
  await check("save persists", (await browser.storage.local.get("config")).config.triggers.newMail === true && $("#save").disabled);
  $("#tNewMail").click(); $("#run").click(); await sleep(4000);
  await check("run now from window", /Acted on/.test($("#status").textContent), $("#status").textContent);
  $("#revert").click(); await sleep(2500);
  const v2 = browser.extension.getViews().find((v) => v.location.href.includes("window.html"));
  await check("revert restores", v2.document.querySelector("#tNewMail").checked === true);
  // Export and import of settings.
  {
    const v = browser.extension.getViews().find((x) => x.location.href.includes("window.html"));
    const q = (sel) => v.document.querySelector(sel);
    const exported = JSON.parse(v.buildExport({ folders: [], rules: [], marker: 1 }));
    await check("export file format", exported.format === "power-filter-now-settings" && exported.config.marker === 1 && !("accepted" in exported));
    const url = URL.createObjectURL(new Blob([v.buildExport({ rules: [] })], { type: "application/json" }));
    const id = await browser.downloads.download({ url, filename: "export-test.json", saveAs: false });
    await sleep(2000);
    const [dl] = await browser.downloads.search({ id });
    await check("export downloads a file", dl.state === "complete" && dl.filename.endsWith("export-test.json"), JSON.stringify(dl));

    const before = JSON.stringify(await browser.storage.local.get("config"));
    const acceptedBefore = JSON.stringify(await browser.storage.local.get("accepted"));
    const rule = (from, dest) => ({ conditions: [{ attrib: "from", op: "contains", value: from, header: "" }], actions: [{ type: "move", value: dest }] });
    const settings = { folders: [src, "mailbox://nobody@Local%20Folders/Gone"], rules: [rule("a.example", dst), rule("b.example", "mailbox://nobody@Local%20Folders/AlsoGone")],
      which: { mode: "unread", days: 30 }, triggers: Object.assign(cfg().triggers, { periodMinutes: 7 }), debug: { log: true, preview: true } };
    const give = async (text) => {
      const dt = new v.DataTransfer(); dt.items.add(new v.File([text], "s.json"));
      q("#importFile").files = dt.files; q("#importFile").dispatchEvent(new v.Event("change")); await sleep(1000);
    };
    await give(JSON.stringify({ format: "power-filter-now-settings", config: settings }));
    await check("import fills the window", q("#rules").querySelectorAll(".rule").length === 2 && q("#which").value === "unread" && q("#tMinutes").value === "7" && q("#dPreview").checked && q("#dLog").checked);
    await check("import is unsaved until Save", !q("#save").disabled && JSON.stringify(await browser.storage.local.get("config")) === before);
    await check("import reports missing folders", /dropped/.test(q("#status").textContent) && /destination/.test(q("#status").textContent), q("#status").textContent);
    await check("import keeps the disclaimer answer", JSON.stringify(await browser.storage.local.get("accepted")) === acceptedBefore);
    q("#save").click(); await sleep(800);
    const saved = (await browser.storage.local.get("config")).config;
    await check("imported settings save", saved.rules.length === 2 && saved.folders.length === 1 && saved.which.mode === "unread");
    await P.configure(cfg());
    for (const [name, text] of [["not JSON", "{oops"], ["wrong file", JSON.stringify({ hello: 1 })], ["bad rules", JSON.stringify({ format: "power-filter-now-settings", config: { rules: [{ conditions: [{ attrib: "nonsense" }], actions: [] }] } })]]) {
      await give(text);
      await check("import rejects: " + name, /^Not imported/.test(q("#status").textContent) && q("#rules").querySelectorAll(".rule").length === 2, q("#status").textContent);
    }
  }
  const win = browser.extension.getViews().find((v) => v.location.href.includes("window.html")).document;
  win.querySelector("#about").click(); await sleep(500);
  await check("about box", win.querySelector("#aboutDialog").open && win.querySelector("#aboutVersion").textContent === `Version ${browser.runtime.getManifest().version}`);
  win.querySelector("#showDisclaimer").click(); await sleep(300);
  await check("disclaimer viewable from About", win.querySelector("#disclaimerDialog").open && win.querySelector("#disclaimerAccept").hidden);
  win.querySelector("#closeDisclaimer").click();
  win.querySelector("#closeAbout").click();
  win.querySelector("#eraseLog").click(); await sleep(1000);
  await check("clear log button", (await raw.readLog()) === "");
  // Folders renamed, moved, trashed and deleted.
  {
    await browser.storage.local.set({ config: cfg() });
    await sleep(500);
    await H.empty(src);
    const top = await H.makeFolder(local, "Old"), sub = await H.makeFolder(top, "Sub"), holder = await H.makeFolder(local, "Holder");
    const config = () => browser.storage.local.get("config").then((s) => s.config);
    const settings = cfg({ folders: [top, sub], rules: [
      { conditions: [T("any", "", "")], actions: [{ type: "copy", value: sub }] },
    ], triggers: trig({ archive: true }) });
    delete settings.matchMode; delete settings.terms; delete settings.actions;
    await browser.storage.local.set({ config: settings });
    await sleep(1000);
    await H.add(top, msg("copied-once"), { read: false });
    await H.archive(top); await sleep(5000);
    await check("history recorded before rename", (await H.history()).some((k) => k.startsWith(`copy:${sub}|`)));

    await browser.windows.create({ url: browser.runtime.getURL("ui/window.html"), type: "popup", width: 960, height: 860 });
    await sleep(3000);
    const views = browser.extension.getViews().filter((v) => v.location.href.includes("window.html"));
    const v = views[views.length - 1];
    const q = (sel) => v.document.querySelector(sel);
    q("#dLog").click(); // an unsaved edit that must survive
    await sleep(300);

    const added = await H.makeFolder(local, "Added"); await sleep(2000);
    const listed = () => [...v.document.querySelectorAll("#folders input")].some((b) => b.dataset.uri === added);
    const offered = () => [...q("#rules select.kind + .value select").options].some((o) => o.value === added);
    await check("new folder appears in the folder list", listed());
    await check("new folder appears in the destinations", offered());
    await check("new folder leaves the settings unchanged", q("#dLog").checked === false && (await config()).debug.log === true);

    await H.renameFolder(top, "New"); await sleep(3000);
    const renamed = `${local}/New`, renamedSub = `${renamed}/Sub`;
    let c = await config();
    await check("rename updates saved settings", c.folders.includes(renamed) && c.folders.includes(renamedSub) && c.rules[0].actions[0].value === renamedSub, JSON.stringify(c.folders));
    await check("rename updates history", (await H.history()).some((k) => k.startsWith(`copy:${renamedSub}|`)));
    await check("rename updates the open window", q("#rules select.kind + .value select").value === renamedSub && /is now "New"/.test(q("#status").textContent), q("#status").textContent);
    await check("unsaved edit kept through rename", !q("#save").disabled && q("#dLog").checked === false && c.debug.log === true);
    q("#dLog").click(); await sleep(300);
    await check("window still matches saved settings", q("#save").disabled);

    await H.moveFolder(renamed, holder); await sleep(3000);
    const moved = `${holder}/New`, movedSub = `${moved}/Sub`;
    c = await config();
    await check("move updates saved settings", c.folders.includes(moved) && c.folders.includes(movedSub) && c.rules[0].actions[0].value === movedSub, JSON.stringify(c.folders));

    await H.moveFolder(moved, await H.trashUri(local)); await sleep(3000);
    c = await config();
    await check("trashed folder is not followed", c.rules[0].actions[0].value === movedSub, c.rules[0].actions[0].value);
    await check("window flags a trashed folder", /moved to Trash/.test(q("#status").textContent) && /missing/.test(q("#rules select.kind + .value select").selectedOptions[0].textContent), q("#status").textContent);

    const gone = await H.makeFolder(local, "Gone");
    c.rules[0].actions[0].value = gone;
    await browser.storage.local.set({ config: c });
    await sleep(500);
    await H.removeFolder(gone); await sleep(2000);
    await check("deleted folder is left named", (await config()).rules[0].actions[0].value === gone);
    await check("folder changes logged", /\[folders\] "Old" is now "New"/.test(await raw.readLog()) && /was deleted/.test(await raw.readLog()), await raw.readLog());
    await P.configure(cfg());
  }
  // Closing with unsaved changes.
  {
    const popups = async () => (await browser.windows.getAll()).filter((w) => w.type === "popup");
    for (const w of await popups()) await browser.windows.remove(w.id);
    await sleep(1000);
    const stored = () => browser.storage.local.get("config").then((s) => s.config);
    const base = cfg({ folders: [src], terms: [T("from", "contains", "a")] });
    await browser.storage.local.set({ config: base });
    let v;
    const q = (sel) => v.document.querySelector(sel);
    const open = async () => {
      await browser.windows.create({ url: browser.runtime.getURL("ui/window.html"), type: "popup", width: 960, height: 860 });
      await sleep(3000);
      v = browser.extension.getViews().filter((x) => x.location.href.includes("window.html")).pop();
    };
    await open();
    await check("clean window does not hold a quit", (await H.closeAttempt("quit")) === false);
    q("#tSent").click(); await sleep(500);
    for (const [how, name] of [["x", "title bar close"], ["ctrlw", "Ctrl+W"], ["quit", "quit"]]) {
      const held = await H.closeAttempt(how); await sleep(800);
      await check(name + " is held and asks", held === true && q("#unsavedDialog").open, String(held));
      q("#unsavedCancel").click(); await sleep(300);
    }
    q("#close").click(); await sleep(500);
    await check("Close button asks", q("#unsavedDialog").open);
    q("#unsavedDiscard").click(); await sleep(1500);
    await check("Discard closes without saving", (await popups()).length === 0 && (await stored()).triggers.sent === false);
    await open();
    q("#tSent").click(); await sleep(500);
    await H.closeAttempt("x"); await sleep(800);
    q("#unsavedSave").click(); await sleep(1500);
    await check("Save saves and closes", (await popups()).length === 0 && (await stored()).triggers.sent === true);
    await open();
    const box = q('#rules .rule .row > .part:nth-child(2) .value input[type="text"]');
    box.value = ""; box.dispatchEvent(new v.Event("input")); await sleep(500);
    await H.closeAttempt("x"); await sleep(800);
    q("#unsavedSave").click(); await sleep(800);
    await check("a save that fails keeps the window open", (await popups()).length === 1 && !q("#unsavedDialog").open && /Not saved/.test(q("#status").textContent), q("#status").textContent);
    await P.configure(cfg());
  }
  await H.log(`DONE fails=${fails}`);
}
main().catch(async (e) => { await H.log("CRASH " + e.message + " " + e.stack); await H.log("DONE"); }).finally(() => H.quit());
