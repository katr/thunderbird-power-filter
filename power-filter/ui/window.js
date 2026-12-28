/* This Source Code Form is subject to the terms of the Mozilla Public License,
 * v. 2.0. If a copy of the MPL was not distributed with this file, You can
 * obtain one at https://mozilla.org/MPL/2.0/.
 * Copyright (c) 2026 KATR Software Inc. */

"use strict";

const TEXT_OPS = [
  ["contains", "contains"],
  ["notContains", "doesn't contain"],
  ["is", "is"],
  ["isnt", "isn't"],
  ["beginsWith", "begins with"],
  ["endsWith", "ends with"],
];
const IS_ISNT = [["is", "is"], ["isnt", "isn't"]];

// Attribute -> [label, operators]
const ATTRIBUTES = {
  subject: ["Subject", TEXT_OPS],
  from: ["From", TEXT_OPS],
  body: ["Body", TEXT_OPS.slice(0, 4)],
  date: ["Date", [...IS_ISNT, ["before", "is before"], ["after", "is after"]]],
  priority: ["Priority", [...IS_ISNT, ["higher", "is higher than"], ["lower", "is lower than"]]],
  status: ["Status", IS_ISNT],
  to: ["To", TEXT_OPS],
  cc: ["Cc", TEXT_OPS],
  toOrCc: ["To or Cc", TEXT_OPS],
  allAddresses: ["From, To, Cc or Bcc", TEXT_OPS],
  age: ["Age In Days", [["greater", "is greater than"], ["less", "is less than"], ["is", "is"]]],
  size: ["Size (KB)", [["greater", "is greater than"], ["less", "is less than"]]],
  tags: ["Tags", [...TEXT_OPS.slice(0, 4), ["isEmpty", "is empty"], ["isntEmpty", "isn't empty"]]],
  custom: ["Custom header…", TEXT_OPS],
  any: ["All messages", []],
};

const ACTIONS = {
  move: "Move Message to",
  copy: "Copy Message to",
  forward: "Forward Message to",
  markRead: "Mark As Read",
  markUnread: "Mark As Unread",
  star: "Add Star",
  priority: "Set Priority to",
  tag: "Tag Message",
  junk: "Set Spam Status to",
  delete: "Delete Message",
  popDelete: "Delete From POP Server",
  popFetch: "Fetch From POP Server",
  ignoreThread: "Ignore Thread",
  ignoreSubthread: "Ignore Subthread",
  watchThread: "Watch Thread",
  stop: "Stop Filter Execution",
};

const PRIORITIES = [["2", "Lowest"], ["3", "Low"], ["4", "Normal"], ["5", "High"], ["6", "Highest"]];
const STATUSES = [["1", "Read"], ["2", "Replied"], ["4", "Starred"], ["4096", "Forwarded"], ["65536", "New"]];
const JUNK = [["100", "Spam"], ["0", "Not Spam"]];

const DEFAULTS = {
  folders: [],
  rules: [
    {
      conditions: [{ attrib: "from", op: "contains", value: "", header: "" }],
      actions: [{ type: "move", value: "" }],
    },
  ],
  which: { mode: "all", days: 30 },
  triggers: {
    manual: true,
    newMail: false,
    newMailTiming: "before",
    archive: false,
    sent: false,
    periodic: false,
    periodMinutes: 10,
  },
  debug: { log: false, preview: false },
};

const $ = (id) => document.getElementById(id);
let config;
let accounts = [];
let tags = [];
let savedJson = "";
let windowId = null;
let closing = { quitting: false, restart: false };

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function select(options, value, onChange, className = "") {
  const node = el("select", { className });
  // An entry whose value is null starts a group: a non-selectable heading
  // with the following entries beneath it.
  let parent = node;
  for (const [v, label] of options) {
    if (v === null) {
      parent = el("optgroup", { label });
      node.append(parent);
    } else {
      parent.append(el("option", { value: v, textContent: label }));
    }
  }
  if (options.some(([v]) => v === value)) {
    node.value = value;
  }
  node.addEventListener("change", () => onChange(node.value));
  return node;
}

function input(type, value, onInput, props = {}) {
  const node = el("input", { type, ...props });
  node.value = value ?? "";
  node.addEventListener("input", () => onInput(node.value));
  return node;
}

/* ---------- Saving ---------- */

// Nothing is stored until Save is pressed. Edits apply to Run Now only, so a
// one-off run leaves the saved configuration (used by automatic runs) alone.
function snapshot() {
  return JSON.stringify({ ...config, folders: [...config.folders].sort() });
}

function changed() {
  const dirty = snapshot() !== savedJson;
  $("save").disabled = !dirty;
  $("revert").disabled = !dirty;
  $("unsaved").hidden = !dirty;
  // Lets the window be held open if it is closed now.
  browser.powerFilter.setUnsaved(windowId, dirty).catch((e) => console.error(e));
}

async function saveConfig() {
  // An automatic trigger must never be saved with an incomplete filter.
  const t = config.triggers;
  const automatic = t.newMail || t.archive || t.sent || t.periodic;
  const problem = automatic ? validate() : "";
  if (problem) {
    showStatus(`Not saved. ${problem}`, true);
    return false;
  }
  await browser.storage.local.set({ config });
  savedJson = snapshot();
  changed();
  showStatus("Configuration saved.");
  return true;
}

function showStatus(text, isError = false) {
  $("status").textContent = text;
  $("status").classList.toggle("error", isError);
}

/* ---------- Section 1: folders ---------- */

function renderFolders() {
  const box = $("folders");
  const scroll = box.scrollTop;
  box.textContent = "";
  const checked = new Set(config.folders);

  const setChecked = (uri, on) => {
    on ? checked.add(uri) : checked.delete(uri);
    config.folders = [...checked];
  };
  const updateCount = () => {
    $("folderCount").textContent = `${config.folders.length} checked`;
  };

  for (const account of accounts) {
    const all = el("input", { type: "checkbox" });
    const boxes = [];
    const syncAccount = () => {
      const on = boxes.filter((b) => b.checked).length;
      all.checked = on > 0 && on === boxes.length;
      all.indeterminate = on > 0 && on < boxes.length;
    };
    box.append(el("label", { className: "account" }, all, ` ${account.name}`));

    for (const folder of account.folders) {
      const check = el("input", { type: "checkbox", checked: checked.has(folder.uri) });
      check.addEventListener("change", () => {
        setChecked(folder.uri, check.checked);
        syncAccount();
        updateCount();
        changed();
      });
      boxes.push(check);
      const label = el("label", { title: folder.path ?? folder.name }, check, ` ${folder.name}`);
      label.style.paddingInlineStart = `${18 + folder.depth * 18}px`;
      box.append(label);
      check.dataset.uri = folder.uri;
    }

    all.addEventListener("change", () => {
      for (const b of boxes) {
        b.checked = all.checked;
        setChecked(b.dataset.uri, b.checked);
      }
      updateCount();
      changed();
    });
    syncAccount();
  }
  updateCount();
  box.scrollTop = scroll;
}

/* ---------- Section 2: criteria ---------- */

function valueControl(term) {
  const set = (v) => {
    term.value = v;
    changed();
  };
  // Make sure a list control always stores what it shows.
  const choose = (options) => {
    if (!options.some(([v]) => v === term.value)) {
      term.value = options[0]?.[0] ?? "";
    }
    return select(options, term.value, set);
  };
  switch (term.attrib) {
    case "priority":
      return choose(PRIORITIES);
    case "status":
      return choose(STATUSES);
    case "tags":
      if (term.op === "isEmpty" || term.op === "isntEmpty") {
        return el("span");
      }
      return choose(tags.map((t) => [t.key, t.name]));
    case "date":
      return input("date", term.value, set);
    case "age":
    case "size":
      return input("number", term.value, set, { min: 0 });
    default:
      return input("text", term.value, set);
  }
}

/* ---------- Rules ---------- */

function button(text, title, onClick, disabled = false) {
  const node = el("button", { type: "button", textContent: text, title, disabled });
  node.addEventListener("click", () => {
    onClick();
    renderRules();
    changed();
  });
  return node;
}

// Enter in a condition's text box does what the rule's "+" button does:
// add a rule below, then put the cursor in its text box.
function enterAddsRule(event) {
  const target = event.target;
  if (event.key !== "Enter" || event.isComposing || !target.matches('input[type="text"]')) {
    return;
  }
  const row = target.closest(".row");
  if (!row || target.closest(".part") !== row.children[1]) {
    return;
  }
  const blocks = [...$("rules").children];
  const index = blocks.indexOf(row.closest(".rule"));
  event.preventDefault();
  blocks[index].querySelector('button[title="Add a rule below"]').click();
  const next = $("rules").children[index + 1];
  const box = next && [...next.querySelectorAll(".row")[0].children[1].querySelectorAll('input[type="text"]')].pop();
  box?.focus();
}
$("rules").addEventListener("keydown", enterAddsRule);

function conditionPart(term) {
  const attribute = select(
    Object.entries(ATTRIBUTES).map(([k, [label]]) => [k, label]),
    term.attrib,
    (v) => {
      term.attrib = v;
      const ops = ATTRIBUTES[v][1];
      if (!ops.some(([op]) => op === term.op)) {
        term.op = ops[0]?.[0] ?? "";
      }
      term.value = "";
      renderRules();
      changed();
    }
  );
  const part = el("div", { className: "part" }, attribute);
  if (term.attrib === "any") {
    return part;
  }
  part.append(
    select(ATTRIBUTES[term.attrib][1], term.op, (v) => {
      term.op = v;
      renderRules();
      changed();
    })
  );
  const value = el("div", { className: "value" });
  if (term.attrib === "custom") {
    value.append(
      input("text", term.header, (v) => {
        term.header = v;
        changed();
      }, { placeholder: "Header, e.g. List-Id" })
    );
  }
  value.append(valueControl(term));
  part.append(value);
  return part;
}

function actionPart(action) {
  const type = select(Object.entries(ACTIONS), action.type, (v) => {
    action.type = v;
    action.value = "";
    renderRules();
    changed();
  }, "kind");
  return el("div", { className: "part" }, type, el("div", { className: "value" }, actionValue(action)));
}

const newCondition = (like) => ({
  attrib: like.attrib,
  op: like.op,
  value: "",
  header: like.header ?? "",
});

function renderRules() {
  const box = $("rules");
  const scroll = box.scrollTop;
  box.textContent = "";
  const rules = config.rules;
  const swap = (i, j) => ([rules[i], rules[j]] = [rules[j], rules[i]]);

  rules.forEach((rule, index) => {
    const block = el("div", { className: "rule" });
    const { conditions, actions } = rule;
    const lines = Math.max(conditions.length, actions.length);
    for (let i = 0; i < lines; i++) {
      const condition = conditions[i];
      const action = actions[i];
      const tools = el("div", { className: "tools" });
      if (i === 0) {
        tools.append(
          button("↑", "Move this rule up", () => swap(index, index - 1), index === 0),
          button("↓", "Move this rule down", () => swap(index, index + 1), index === rules.length - 1),
          button("&", "Add a condition that must also match", () => conditions.push(newCondition(conditions[0]))),
          button("⇉", "Add another action", () => actions.push({ type: "markRead", value: "" })),
          // A new rule starts with the same field and destination as this one.
          button("+", "Add a rule below", () =>
            rules.splice(index + 1, 0, {
              conditions: [newCondition(conditions[0])],
              actions: actions.map((a) => ({ ...a })),
            })
          ),
          button("−", "Remove this rule", () => rules.splice(index, 1), rules.length === 1)
        );
      } else {
        if (condition) {
          tools.append(button("− and", "Remove this condition", () => conditions.splice(i, 1)));
        }
        if (action) {
          tools.append(button("− action", "Remove this action", () => actions.splice(i, 1)));
        }
      }
      block.append(
        el("div", { className: "row" },
          el("span", { className: "word", textContent: i && condition ? "and" : "" }),
          condition ? conditionPart(condition) : el("span"),
          el("span", { className: "word", textContent: action ? (i ? "+" : "→") : "" }),
          el("span"),
          action ? actionPart(action) : el("span"),
          tools)
      );
    }
    box.append(block);
  });
  box.scrollTop = scroll;
}

/* ---------- Sorting ---------- */

// The text a condition shows: the chosen name for list values, else what was typed.
function conditionText({ attrib, value }) {
  const list = { priority: PRIORITIES, status: STATUSES, tags: tags.map((t) => [t.key, t.name]) }[attrib];
  return list?.find(([v]) => v === value)?.[1] ?? String(value);
}

// "account/Parent/Child" of a rule's first move or copy; "" if it has none.
function destinationText({ actions }) {
  const target = actions.find((a) => a.type === "move" || a.type === "copy")?.value;
  if (!target) {
    return "";
  }
  for (const account of accounts) {
    const folder = account.folders.find((f) => f.uri === target);
    if (folder) {
      return `${account.name}/${folder.path ?? folder.name}`;
    }
  }
  return target;
}

// A rule sorts by its first condition. Rules that tie keep their order, and
// rules with nothing to sort by go last.
function sortRules(by) {
  const keys = (rule) => {
    const first = rule.conditions[0];
    const text = conditionText(first);
    if (by === "destination") {
      return [destinationText(rule), text];
    }
    return by === "field" ? [ATTRIBUTES[first.attrib][0], text] : [text];
  };
  const compare = (a, b) =>
    !a || !b ? !a - !b : a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });
  config.rules.sort((x, y) => {
    const a = keys(x);
    const b = keys(y);
    return a.reduce((result, key, i) => result || compare(key, b[i]), 0);
  });
}

/* ---------- Action targets ---------- */

function actionValue(action) {
  const set = (v) => {
    action.value = v;
    changed();
  };
  const choose = (options) => {
    if (!options.some(([v]) => v === action.value)) {
      action.value = options[0]?.[0] ?? "";
    }
    return select(options, action.value, set);
  };
  switch (action.type) {
    case "move":
    case "copy": {
      const options = [["", "Choose a folder…"]];
      for (const account of accounts) {
        const fileable = account.folders.filter((f) => f.canFile);
        if (fileable.length) {
          options.push([null, account.name]);
        }
        for (const f of fileable) {
          options.push([f.uri, f.path ?? f.name]);
        }
      }
      // Keep a saved destination even if its account is not listed right now.
      if (action.value && !options.some(([v]) => v === action.value)) {
        options.splice(1, 0, [action.value, `(missing) ${action.value}`]);
      }
      return select(options, action.value, set);
    }
    case "forward":
      return input("email", action.value, set, { placeholder: "address@example.com" });
    case "priority":
      return choose(PRIORITIES);
    case "tag":
      return choose(tags.map((t) => [t.key, t.name]));
    case "junk":
      return choose(JUNK);
    default:
      return el("span");
  }
}

/* ---------- Options ---------- */

// Each bound control can be refreshed from the settings, for Import.
const syncers = [];

function bindCheck(id, object, key) {
  syncers.push(() => ($(id).checked = object[key]));
  $(id).checked = object[key];
  $(id).addEventListener("change", () => {
    object[key] = $(id).checked;
    updateEnabled();
    changed();
  });
}

function bindValue(id, object, key, number = false) {
  syncers.push(() => ($(id).value = object[key]));
  $(id).value = object[key];
  $(id).addEventListener("input", () => {
    object[key] = number ? Number($(id).value) : $(id).value;
    updateEnabled();
    changed();
  });
}

function updateEnabled() {
  $("tTiming").disabled = !config.triggers.newMail;
  $("tMinutes").disabled = !config.triggers.periodic;
  $("daysBox").hidden = !["newer", "older"].includes(config.which.mode);
  $("run").disabled = !config.triggers.manual;
  $("run").title = config.triggers.manual ? "" : "Check \"Manually Run\" to enable";
  $("run").textContent = config.debug.preview ? "Run Now (preview)" : "Run Now";
}

/* ---------- Running ---------- */

function validate() {
  if (!config.folders.length) {
    return "Check at least one folder.";
  }
  for (const [n, rule] of config.rules.entries()) {
    const where = `Rule ${n + 1}`;
    for (const t of rule.conditions) {
      const needsValue = !["isEmpty", "isntEmpty"].includes(t.op) && t.attrib !== "any";
      if (needsValue && !String(t.value).trim()) {
        return `${where} has a condition with no value.`;
      }
      if (t.attrib === "custom" && !/^[^\s:]+$/.test(t.header.trim())) {
        return `${where} needs a header name (no spaces or colon).`;
      }
    }
    for (const a of rule.actions) {
      if (["move", "copy"].includes(a.type) && !a.value) {
        return `${where}: choose a destination folder.`;
      }
      if (a.type === "forward" && !/^\S+@\S+$/.test(a.value.trim())) {
        return `${where}: enter an email address.`;
      }
      if (a.type === "tag" && !a.value) {
        return `${where}: choose a tag.`;
      }
    }
  }
  return "";
}

async function runNow() {
  const problem = validate();
  if (problem) {
    showStatus(problem, true);
    return;
  }
  $("run").disabled = true;
  showStatus("Running…");
  try {
    const r = await browser.powerFilter.run(config);
    const summary = `${r.preview ? "Preview: would act on" : "Acted on"} ${r.matched} message(s) in ${r.folders} folder(s).`;
    showStatus([summary, ...r.errors].join("\n"), r.errors.length > 0);
  } catch (e) {
    showStatus(`Failed: ${e.message}`, true);
  }
  updateEnabled();
}

function showDisclaimer(needsAcceptance) {
  $("disclaimerAccept").hidden = !needsAcceptance;
  $("disclaimerView").hidden = needsAcceptance;
  $("disclaimerDialog").showModal();
}

async function showLog() {
  $("logText").textContent = (await browser.powerFilter.readLog()) || "The log is empty.";
  $("logDialog").showModal();
  $("logText").scrollTop = $("logText").scrollHeight;
}

async function loadLists() {
  [accounts, tags] = await Promise.all([browser.powerFilter.getFolders(), browser.powerFilter.getTags()]);
  renderFolders();
  renderRules();
}

/* ---------- Folders added, renamed, moved or deleted ---------- */

// Follows the change in what is on screen, keeping unsaved edits unsaved.
async function folderChanged({ kind, from, to, name, newName }) {
  const uses = (cfg) =>
    [...cfg.folders, ...cfg.rules.flatMap((r) => r.actions.map((a) => a.value))].some(
      (v) => v === from || String(v).startsWith(`${from}/`)
    );
  const used = uses(config);
  if (kind === "moved") {
    remapFolders(config, from, to);
    if (savedJson) {
      const saved = JSON.parse(savedJson);
      remapFolders(saved, from, to);
      saved.folders.sort();
      savedJson = JSON.stringify(saved);
    }
  }
  await loadLists();
  changed();
  if (used) {
    const what = {
      moved: `is now "${newName}". The rules and checked folders were updated.`,
      trashed: "was moved to Trash. Choose another folder where it was used.",
      deleted: "was deleted. Choose another folder where it was used.",
    }[kind];
    showStatus(`Folder "${name}" ${what}`, kind !== "moved");
  }
}

/* ---------- Closing ---------- */

function askAboutUnsaved(request) {
  closing = request;
  if (!$("unsavedDialog").open) {
    $("unsavedDialog").showModal();
  }
}

// Carries on closing, or quitting, once the unsaved changes are dealt with.
async function finishClosing() {
  $("unsavedDialog").close();
  await browser.powerFilter.setUnsaved(windowId, false);
  if (!closing.quitting) {
    window.close();
  } else if (!(await browser.powerFilter.quit(closing.restart))) {
    changed(); // something else stopped the quit
  }
}

/* ---------- Export and import ---------- */

const EXPORT_FORMAT = "power-filter-now-settings";

// Saved or imported settings laid over the defaults, so missing parts are filled in.
function withDefaults(stored) {
  const result = structuredClone(DEFAULTS);
  for (const [key, value] of Object.entries(migrate(stored) ?? {})) {
    result[key] = ["which", "triggers", "debug"].includes(key) ? { ...result[key], ...value } : value;
  }
  return result;
}

// The disclaimer acceptance is not part of the file: each installation asks for itself.
function buildExport(cfg) {
  return JSON.stringify(
    {
      format: EXPORT_FORMAT,
      exported: new Date().toISOString(),
      addonVersion: browser.runtime.getManifest().version,
      config: cfg,
    },
    null,
    2
  );
}

function parseImport(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new Error("That file is not valid JSON.");
  }
  if (data?.format !== EXPORT_FORMAT || !data.config || typeof data.config !== "object") {
    throw new Error("That is not a Power Filter Now settings file.");
  }
  const cfg = withDefaults(data.config);
  const shapeOk =
    Array.isArray(cfg.folders) &&
    Array.isArray(cfg.rules) &&
    cfg.rules.length > 0 &&
    cfg.rules.every(
      (r) =>
        Array.isArray(r?.conditions) &&
        r.conditions.length > 0 &&
        r.conditions.every((c) => c && c.attrib in ATTRIBUTES) &&
        Array.isArray(r.actions) &&
        r.actions.length > 0 &&
        r.actions.every((a) => a && a.type in ACTIONS)
    );
  if (!shapeOk) {
    throw new Error("The rules in that file are incomplete or from a newer version.");
  }
  return cfg;
}

async function exportSettings() {
  const url = URL.createObjectURL(new Blob([buildExport(config)], { type: "application/json" }));
  try {
    await browser.downloads.download({ url, filename: "power-filter-settings.json", saveAs: true });
    showStatus("Settings exported (what is in the window now, saved or not).");
  } catch (e) {
    if (!/cancel/i.test(e.message)) {
      showStatus(`Could not export: ${e.message}`, true);
    }
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
}

// Replaces what is in the window. Nothing is stored until Save.
function applyImport(cfg) {
  const known = new Set(accounts.flatMap((a) => a.folders.map((f) => f.uri)));
  const missing = cfg.folders.filter((u) => !known.has(u));
  config.folders = cfg.folders.filter((u) => known.has(u));
  config.rules = cfg.rules;
  Object.assign(config.which, cfg.which);
  Object.assign(config.triggers, cfg.triggers);
  Object.assign(config.debug, cfg.debug);
  syncers.forEach((sync) => sync());
  updateEnabled();
  renderFolders();
  renderRules();
  changed();
  const unknownTargets = cfg.rules
    .flatMap((r) => r.actions)
    .filter((a) => ["move", "copy"].includes(a.type) && a.value && !known.has(a.value)).length;
  const notes = [];
  if (missing.length) {
    notes.push(`${missing.length} checked folder(s) are not in this profile and were dropped.`);
  }
  if (unknownTargets) {
    notes.push(`${unknownTargets} move/copy destination(s) are not in this profile; choose new ones.`);
  }
  showStatus(["Settings imported. Click Save to keep them.", ...notes].join("\n"), notes.length > 0);
}

async function importFile(file) {
  try {
    applyImport(parseImport(await file.text()));
  } catch (e) {
    showStatus(`Not imported. ${e.message}`, true);
  }
}

async function init() {
  windowId = (await browser.windows.getCurrent()).id;
  config = withDefaults((await browser.storage.local.get("config")).config);

  bindValue("which", config.which, "mode");
  bindValue("days", config.which, "days", true);
  bindCheck("tManual", config.triggers, "manual");
  bindCheck("tNewMail", config.triggers, "newMail");
  bindValue("tTiming", config.triggers, "newMailTiming");
  bindCheck("tArchive", config.triggers, "archive");
  bindCheck("tSent", config.triggers, "sent");
  bindCheck("tPeriodic", config.triggers, "periodic");
  bindValue("tMinutes", config.triggers, "periodMinutes", true);
  bindCheck("dLog", config.debug, "log");
  bindCheck("dPreview", config.debug, "preview");
  $("save").addEventListener("click", saveConfig);
  $("revert").addEventListener("click", () => location.reload());

  // One at a time, in the order they happen.
  let folderChanges = Promise.resolve();
  const queue = (task) => (folderChanges = folderChanges.then(task).catch((e) => console.error(e)));
  let addedTimer = null;
  browser.powerFilter.onFolderChanged.addListener((change) => {
    if (change.kind !== "added") {
      queue(() => folderChanged(change));
      return;
    }
    // A server can announce many folders at once; relist after the last.
    clearTimeout(addedTimer);
    addedTimer = setTimeout(() => queue(loadLists), 500);
  });
  $("sort").addEventListener("click", () => {
    const before = snapshot();
    sortRules($("sortBy").value);
    renderRules();
    changed();
    showStatus(
      snapshot() === before
        ? "The rules are already in that order."
        : "Rules sorted. Order matters when a message matches more than one rule: try Preview, then Save to keep it."
    );
  });
  $("run").addEventListener("click", runNow);
  $("close").addEventListener("click", () => {
    if ($("save").disabled) {
      window.close();
    } else {
      askAboutUnsaved({ quitting: false });
    }
  });
  browser.powerFilter.onCloseRequested.addListener((request) => {
    if (request.windowId === windowId) {
      askAboutUnsaved(request);
    }
  });
  $("unsavedSave").addEventListener("click", async () => {
    if (await saveConfig()) {
      await finishClosing();
    } else {
      $("unsavedDialog").close(); // the status line says why
    }
  });
  $("unsavedDiscard").addEventListener("click", finishClosing);
  $("unsavedCancel").addEventListener("click", () => $("unsavedDialog").close());
  $("refresh").addEventListener("click", loadLists);
  $("exportSettings").addEventListener("click", exportSettings);
  $("importSettings").addEventListener("click", () => $("importFile").click());
  $("importFile").addEventListener("change", async () => {
    const file = $("importFile").files[0];
    $("importFile").value = "";
    if (file) {
      await importFile(file);
    }
  });
  $("viewLog").addEventListener("click", showLog);
  $("about").addEventListener("click", () => {
    const manifest = browser.runtime.getManifest();
    $("aboutName").textContent = manifest.name;
    $("aboutVersion").textContent = `Version ${manifest.version}`;
    $("aboutDescription").textContent = manifest.description;
    $("aboutDialog").showModal();
  });
  $("showDisclaimer").addEventListener("click", () => showDisclaimer(false));
  $("closeDisclaimer").addEventListener("click", () => $("disclaimerDialog").close());
  $("declineDisclaimer").addEventListener("click", () => window.close());
  $("acceptDisclaimer").addEventListener("click", async () => {
    await browser.storage.local.set({ accepted: { version: DISCLAIMER_VERSION, date: new Date().toISOString() } });
    $("disclaimerDialog").close();
  });
  // Until it is accepted, Escape must not dismiss the disclaimer.
  $("disclaimerDialog").addEventListener("cancel", (event) => {
    if (!$("disclaimerAccept").hidden) {
      event.preventDefault();
    }
  });
  $("closeAbout").addEventListener("click", () => $("aboutDialog").close());
  $("aboutLink").addEventListener("click", (event) => {
    event.preventDefault();
    browser.windows.openDefaultBrowser($("aboutLink").href);
  });
  $("revealLog").addEventListener("click", () =>
    browser.powerFilter.showLogFile().catch((e) => showStatus(`Could not show the log: ${e.message}`, true))
  );
  $("eraseLog").addEventListener("click", () =>
    browser.powerFilter.clearLog().then(
      () => showStatus("Log cleared."),
      (e) => showStatus(`Could not clear the log: ${e.message}`, true)
    )
  );
  $("openLog").addEventListener("click", () =>
    browser.powerFilter.openLog().catch((e) => showStatus(`Could not open the log: ${e.message}`, true))
  );
  $("closeLog").addEventListener("click", () => $("logDialog").close());
  $("clearLog").addEventListener("click", async () => {
    await browser.powerFilter.clearLog();
    $("logText").textContent = "The log is empty.";
  });
  $("showLogFile").addEventListener("click", () => browser.powerFilter.showLogFile());

  // The buttons are labelled for Windows; elsewhere there is no Notepad or Explorer.
  const { os } = await browser.runtime.getPlatformInfo();
  if (os !== "win") {
    $("openLog").textContent = "Open log";
    $("revealLog").textContent = os === "mac" ? "Show log in Finder" : "Show log in folder";
  }
  updateEnabled();
  const { accepted } = await browser.storage.local.get("accepted");
  if (!(accepted?.version >= DISCLAIMER_VERSION)) {
    showDisclaimer(true);
  }
  await loadLists();
  savedJson = snapshot();
  changed();
}

init();
