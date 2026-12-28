/* This Source Code Form is subject to the terms of the Mozilla Public License,
 * v. 2.0. If a copy of the MPL was not distributed with this file, You can
 * obtain one at https://mozilla.org/MPL/2.0/.
 * Copyright (c) 2026 KATR Software Inc. */

"use strict";

/* globals ExtensionCommon, ChromeUtils, Services, Cc, Ci, Cr, Components, IOUtils, PathUtils */

var powerFilter = class extends ExtensionCommon.ExtensionAPI {
  getAPI(context) {
    this.engine ??= createEngine();
    const engine = this.engine;
    return {
      powerFilter: {
        getFolders: async () => engine.getFolders(),
        getTags: async () => engine.getTags(),
        configure: async (config) => engine.configure(config),
        run: async (config) => engine.runManual(config),
        readLog: async () => engine.readLog(),
        clearLog: async () => engine.clearLog(),
        openLog: async () => engine.openLog(),
        showLogFile: async () => engine.showLogFile(),
        onFolderChanged: new ExtensionCommon.EventManager({
          context,
          name: "powerFilter.onFolderChanged",
          register: (fire) => engine.onFolderChanged((change) => fire.async(change)),
        }).api(),
        setUnsaved: async (windowId, unsaved) =>
          engine.setUnsaved(context.extension.windowManager.get(windowId, context).window, windowId, unsaved),
        quit: async (restart) => engine.quit(restart),
        onCloseRequested: new ExtensionCommon.EventManager({
          context,
          name: "powerFilter.onCloseRequested",
          register: (fire) => engine.onCloseRequested((request) => fire.async(request)),
        }).api(),
      },
    };
  }

  onShutdown(isAppShutdown) {
    this.engine?.shutdown();
    this.engine = null;
    if (!isAppShutdown) {
      Services.obs.notifyObservers(null, "startupcache-invalidate");
    }
  }
};

function createEngine() {
  const { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
  const { MailUtils } = ChromeUtils.importESModule("resource:///modules/MailUtils.sys.mjs");
  const { MessageArchiver } = ChromeUtils.importESModule("resource:///modules/MessageArchiver.sys.mjs");
  const { MessageSend } = ChromeUtils.importESModule("resource:///modules/MessageSend.sys.mjs");
  const { setTimeout, clearTimeout, setInterval, clearInterval } =
    ChromeUtils.importESModule("resource://gre/modules/Timer.sys.mjs");

  const LOG_PATH = PathUtils.join(PathUtils.profileDir, "power-filter.log");
  const HISTORY_PATH = PathUtils.join(PathUtils.profileDir, "power-filter-history.json");
  const LOG_LIMIT = 5 * 1024 * 1024;
  const HISTORY_LIMIT = 20000;

  const Attr = Ci.nsMsgSearchAttrib;
  const Op = Ci.nsMsgSearchOp;
  const Action = Ci.nsMsgFilterAction;

  const ATTRIBUTES = {
    subject: Attr.Subject,
    from: Attr.Sender,
    body: Attr.Body,
    date: Attr.Date,
    priority: Attr.Priority,
    status: Attr.MsgStatus,
    to: Attr.To,
    cc: Attr.CC,
    toOrCc: Attr.ToOrCC,
    allAddresses: Attr.AllAddresses,
    age: Attr.AgeInDays,
    size: Attr.Size,
    tags: Attr.Keywords,
  };
  const OPERATORS = {
    contains: Op.Contains,
    notContains: Op.DoesntContain,
    is: Op.Is,
    isnt: Op.Isnt,
    beginsWith: Op.BeginsWith,
    endsWith: Op.EndsWith,
    isEmpty: Op.IsEmpty,
    isntEmpty: Op.IsntEmpty,
    before: Op.IsBefore,
    after: Op.IsAfter,
    higher: Op.IsHigherThan,
    lower: Op.IsLowerThan,
    greater: Op.IsGreaterThan,
    less: Op.IsLessThan,
  };
  const ACTIONS = {
    move: [Action.MoveToFolder, "Move to"],
    copy: [Action.CopyToFolder, "Copy to"],
    forward: [Action.Forward, "Forward to"],
    markRead: [Action.MarkRead, "Mark as read"],
    markUnread: [Action.MarkUnread, "Mark as unread"],
    star: [Action.MarkFlagged, "Add star"],
    priority: [Action.ChangePriority, "Set priority to"],
    tag: [Action.AddTag, "Tag"],
    junk: [Action.JunkScore, "Set spam status to"],
    delete: [Action.Delete, "Delete"],
    popDelete: [Action.DeleteFromPop3Server, "Delete from POP server"],
    popFetch: [Action.FetchBodyFromPop3Server, "Fetch from POP server"],
    ignoreThread: [Action.KillThread, "Ignore thread"],
    ignoreSubthread: [Action.KillSubthread, "Ignore subthread"],
    watchThread: [Action.WatchThread, "Watch thread"],
    stop: [Action.StopExecution, "Stop filter execution"],
  };

  // A custom search term that means "is one of the messages already chosen".
  // It lets Thunderbird's own filter runner carry out the actions on exactly
  // those messages.
  const TERM_ID = `power-filter-now@katr.com#${Date.now()}`;
  const selections = new Map();
  MailServices.filters.addCustomTerm({
    id: TERM_ID,
    name: "Power Filter selection",
    needsBody: false,
    getEnabled: () => true,
    getAvailable: () => true,
    getAvailableOperators: () => [Op.Is],
    match: (hdr, value) => !!selections.get(value)?.has(hdrKey(hdr)),
    QueryInterface: ChromeUtils.generateQI(["nsIMsgSearchCustomTerm"]),
  });

  let config = null;
  let queue = Promise.resolve();
  let history = null;
  let periodicTimer = null;
  let periodicMinutes = 0;
  let newMailListening = false;
  let flushTimer = null;
  const pendingNew = new Map();
  let shuttingDown = false;

  function hdrKey(hdr) {
    return `${hdr.folder.URI}#${hdr.messageKey}`;
  }

  // Run one job at a time.
  function enqueue(job) {
    const result = queue.then(job);
    queue = result.catch((e) => console.error("Power Filter:", e));
    return result;
  }

  function existingFolder(uri) {
    try {
      return MailUtils.getExistingFolder(uri);
    } catch (e) {
      return null;
    }
  }

  // "Parent/Child" path of a folder below its account, so that same-named
  // folders nested differently can be told apart.
  function folderPath(folder) {
    const names = [];
    for (let f = folder; f && f.parent; f = f.parent) {
      names.unshift(f.localizedName ?? f.prettyName);
    }
    return names.join("/");
  }

  function folderLabel(uri) {
    const folder = existingFolder(uri);
    return folder ? `${folderPath(folder)} on ${folder.server.prettyName}` : uri;
  }

  /* ---------- Log ---------- */

  async function writeLog(cfg, lines) {
    if (!(cfg.debug.log || cfg.debug.preview) || !lines.length) {
      return;
    }
    const stamp = new Date().toLocaleString("sv-SE");
    const text = lines.map((l) => `${stamp}  ${l}\r\n`).join("");
    try {
      const info = await IOUtils.stat(LOG_PATH).catch(() => null);
      if (info && info.size > LOG_LIMIT) {
        await IOUtils.move(LOG_PATH, `${LOG_PATH}.old`);
      }
      await IOUtils.writeUTF8(LOG_PATH, text, { mode: "appendOrCreate" });
    } catch (e) {
      console.error("Power Filter: could not write log", e);
    }
  }

  /* ---------- Building the native filter ---------- */

  function buildTerm(filter, spec, matchAll) {
    const term = filter.createTerm();
    let attrib = ATTRIBUTES[spec.attrib];
    if (spec.attrib === "custom") {
      attrib = Attr.OtherHeader + 1;
    }
    term.attrib = attrib;
    term.op = OPERATORS[spec.op];
    if (spec.attrib === "custom") {
      term.arbitraryHeader = spec.header.trim();
    }
    const value = term.value;
    value.attrib = attrib;
    switch (spec.attrib) {
      case "date": {
        const [y, m, d] = spec.value.split("-").map(Number);
        value.date = new Date(y, m - 1, d).getTime() * 1000;
        break;
      }
      case "priority":
        value.priority = Number(spec.value);
        break;
      case "status":
        value.status = Number(spec.value);
        break;
      case "age":
        value.age = Number(spec.value);
        break;
      case "size":
        value.size = Number(spec.value);
        break;
      default:
        value.str = spec.value ?? "";
    }
    term.value = value;
    term.booleanAnd = matchAll;
    return term;
  }

  function newFilter(list) {
    const filter = list.createFilter("Power Filter Now");
    filter.enabled = true;
    filter.filterType = Ci.nsMsgFilterType.Manual;
    return filter;
  }

  function buildMatcher(folder, group) {
    const list = MailServices.filters.getTempFilterList(folder);
    const filter = newFilter(list);
    for (const spec of group.conditions) {
      filter.appendTerm(buildTerm(filter, spec, group.matchAll));
    }
    list.insertFilterAt(0, filter);
    const session = Cc["@mozilla.org/messenger/searchSession;1"].createInstance(Ci.nsIMsgSearchSession);
    session.addScopeTerm(Ci.nsMsgSearchScope.offlineMail, folder);
    for (const term of filter.searchTerms) {
      session.appendTerm(term);
    }
    return { list, filter, session };
  }

  // All messages of the folder matching the criteria, found by the same search
  // Thunderbird uses when filters are run on a folder.
  function search(folder, matcher) {
    return new Promise((resolve, reject) => {
      const hits = [];
      const listener = {
        onNewSearch() {},
        onSearchHit(hdr) {
          hits.push(hdr);
        },
        onSearchDone(status) {
          matcher.session.unregisterListener(listener);
          if (Components.isSuccessCode(status)) {
            resolve(hits);
          } else {
            reject(new Error(`Search failed (${status.toString(16)})`));
          }
        },
      };
      matcher.session.registerListener(listener, matcher.session.allNotifications);
      matcher.session.search(null);
    });
  }

  function passesWhich(hdr, which) {
    const read = !!(hdr.flags & Ci.nsMsgMessageFlags.Read);
    const ageDays = (Date.now() - hdr.date / 1000) / 86400000;
    switch (which.mode) {
      case "unread":
        return !read;
      case "read":
        return read;
      case "newer":
        return ageDays <= which.days;
      case "older":
        return ageDays > which.days;
      default:
        return true;
    }
  }

  // Neighbouring one-condition rules with the same actions become a single
  // "any of" search, so a long list of senders costs one pass over the folder.
  function groupRules(rules) {
    const groups = [];
    for (const rule of rules) {
      const signature = JSON.stringify(rule.actions.map((a) => [a.type, a.value]));
      const last = groups[groups.length - 1];
      if (rule.conditions.length === 1 && last && !last.matchAll && last.signature === signature) {
        last.conditions.push(rule.conditions[0]);
      } else {
        groups.push({
          signature,
          matchAll: rule.conditions.length > 1,
          conditions: [...rule.conditions],
          actions: rule.actions,
        });
      }
    }
    return groups;
  }

  async function findMessages(folder, group) {
    // "All messages" satisfies an "any of" group, and adds nothing to an "all of" one.
    const real = group.conditions.filter((c) => c.attrib !== "any");
    if (!real.length || (!group.matchAll && real.length < group.conditions.length)) {
      return [...folder.messages];
    }
    return search(folder, buildMatcher(folder, { matchAll: group.matchAll, conditions: real }));
  }

  function describeAction(spec) {
    const label = ACTIONS[spec.type][1];
    switch (spec.type) {
      case "move":
      case "copy":
        return `${label} "${folderLabel(spec.value)}"`;
      case "forward":
        return `${label} ${spec.value}`;
      case "junk":
        return `${label} ${spec.value === "100" ? "spam" : "not spam"}`;
      case "priority":
        return `${label} ${["", "", "lowest", "low", "normal", "high", "highest"][spec.value]}`;
      case "tag":
        return `${label} ${MailServices.tags.getTagForKey(spec.value)}`;
      default:
        return label;
    }
  }

  function carryOut(folder, hdrs, actions) {
    const list = MailServices.filters.getTempFilterList(folder);
    const filter = newFilter(list);
    const runKey = `${Date.now()}-${Math.random()}`;
    selections.set(runKey, new Set(hdrs.map(hdrKey)));

    const term = filter.createTerm();
    term.attrib = Attr.Custom;
    term.customId = TERM_ID;
    term.op = Op.Is;
    const value = term.value;
    value.attrib = Attr.Custom;
    value.str = runKey;
    term.value = value;
    term.booleanAnd = true;
    filter.appendTerm(term);

    for (const spec of actions) {
      const action = filter.createAction();
      action.type = ACTIONS[spec.type][0];
      if (spec.type === "move" || spec.type === "copy") {
        action.targetFolderUri = spec.value;
      } else if (spec.type === "forward" || spec.type === "tag") {
        action.strValue = spec.value;
      } else if (spec.type === "priority") {
        action.priority = Number(spec.value);
      } else if (spec.type === "junk") {
        action.junkScore = Number(spec.value);
      }
      filter.appendAction(action);
    }
    list.insertFilterAt(0, filter);

    return new Promise((resolve, reject) => {
      MailServices.filters.applyFiltersToFolders(list, [folder], false, {
        onStartOperation() {},
        onStopOperation(status) {
          selections.delete(runKey);
          if (Components.isSuccessCode(status)) {
            resolve();
          } else {
            reject(new Error(`Thunderbird could not complete the actions (${status.toString(16)})`));
          }
        },
        QueryInterface: ChromeUtils.generateQI(["nsIMsgOperationListener"]),
      });
    });
  }

  /* ---------- History: stops automatic runs repeating a copy or forward ---------- */

  async function loadHistory() {
    if (!history) {
      const saved = await IOUtils.readJSON(HISTORY_PATH).catch(() => []);
      history = new Set(saved);
    }
    return history;
  }

  async function saveHistory() {
    history = new Set([...history].slice(-HISTORY_LIMIT));
    await IOUtils.writeJSON(HISTORY_PATH, [...history]);
  }

  function historyKey(hdr, action) {
    return `${action.type}:${action.value}|${hdr.messageId}`;
  }

  /* ---------- Running ---------- */

  const repeatable = (a) => a.type === "copy" || a.type === "forward";
  // After any of these, later rules leave the message alone.
  const finishes = (a) => ["move", "delete", "popDelete", "stop"].includes(a.type);

  // trigger: "manual", "periodic", "newMail", "archive" or "sent".
  // only: for the event triggers, the messages the event is about.
  // Rules apply from the top down. Returns the number of messages acted on.
  async function processFolder(folder, cfg, trigger, only) {
    const automatic = trigger !== "manual";
    // Settled before any rule runs, so "unread only" is not upset by an earlier rule.
    const eligible = new Set(
      (only ?? [...folder.messages].filter((h) => passesWhich(h, cfg.which))).map((h) => h.messageKey)
    );
    const finished = new Set();
    const given = new Map(); // message key -> actions already given in this run
    const acted = new Set();
    const lines = [];
    if (automatic && cfg.rules.some((r) => r.actions.some(repeatable))) {
      await loadHistory();
    }

    try {
      for (const group of groupRules(cfg.rules)) {
        if (!eligible.size) {
          break;
        }
        const found = (await findMessages(folder, group)).filter(
          (h) => eligible.has(h.messageKey) && !finished.has(h.messageKey)
        );
        // A message already in the rule's move destination is where it belongs.
        if (group.actions.some((a) => a.type === "move" && a.value === folder.URI)) {
          found.forEach((h) => finished.add(h.messageKey));
          continue;
        }

        const batches = new Map();
        for (const hdr of found) {
          if (!given.has(hdr.messageKey)) {
            given.set(hdr.messageKey, new Set());
          }
          const had = given.get(hdr.messageKey);
          const actions = group.actions.filter(
            (a) =>
              !(a.type === "copy" && a.value === folder.URI) &&
              !had.has(`${a.type}:${a.value}`) &&
              !(automatic && repeatable(a) && history.has(historyKey(hdr, a)))
          );
          actions.forEach((a) => had.add(`${a.type}:${a.value}`));
          if (group.actions.some(finishes)) {
            finished.add(hdr.messageKey);
          }
          if (actions.length) {
            const signature = JSON.stringify(actions);
            if (!batches.has(signature)) {
              batches.set(signature, { actions, hdrs: [] });
            }
            batches.get(signature).hdrs.push(hdr);
          }
        }

        for (const { actions, hdrs } of batches.values()) {
          const plan = actions.map(describeAction).join("; ");
          for (const hdr of hdrs) {
            acted.add(hdr.messageKey);
            lines.push(
              `    ${cfg.debug.preview ? "WOULD " : ""}${plan} <- ` +
                `${new Date(hdr.date / 1000).toLocaleDateString("sv-SE")} | ` +
                `${hdr.mime2DecodedAuthor} | ${hdr.mime2DecodedSubject}`
            );
          }
          if (cfg.debug.preview) {
            continue;
          }
          // Record first: a copy can raise a new-mail event before the run returns.
          const once = actions.filter(repeatable);
          if (automatic && once.length) {
            hdrs.forEach((h) => once.forEach((a) => history.add(historyKey(h, a))));
            await saveHistory();
          }
          await carryOut(folder, hdrs, actions);
        }
      }
    } finally {
      await writeLog(cfg, [
        `[${trigger}] ${folderLabel(folder.URI)}: ${acted.size} message(s) matched`,
        ...lines,
      ]);
    }
    return acted.size;
  }

  function isChecked(folder, cfg) {
    return cfg.folders.includes(folder.URI);
  }

  function problemsWith(cfg) {
    for (const a of cfg.rules.flatMap((r) => r.actions)) {
      if ((a.type === "move" || a.type === "copy") && !existingFolder(a.value)) {
        return "A move or copy destination folder no longer exists.";
      }
    }
    return "";
  }

  async function runFolders(cfg, trigger) {
    const result = { matched: 0, folders: 0, errors: [], preview: cfg.debug.preview };
    const problem = problemsWith(cfg);
    if (problem) {
      result.errors.push(problem);
      await writeLog(cfg, [`[${trigger}] ERROR ${problem}`]);
      return result;
    }
    for (const uri of cfg.folders) {
      if (shuttingDown) {
        break;
      }
      const folder = existingFolder(uri);
      if (!folder) {
        await writeLog(cfg, [`[${trigger}] Skipped ${uri}: folder not found`]);
        continue;
      }
      try {
        result.matched += await processFolder(folder, cfg, trigger);
        result.folders++;
      } catch (e) {
        console.error(e);
        result.errors.push(`${folderLabel(uri)}: ${e.message}`);
        await writeLog(cfg, [`[${trigger}] ERROR ${folderLabel(uri)}: ${e.message}`]);
      }
    }
    return result;
  }

  async function runMessages(hdrs, trigger) {
    const cfg = config;
    if (!cfg || problemsWith(cfg)) {
      return;
    }
    const byFolder = new Map();
    for (const hdr of hdrs) {
      if (isChecked(hdr.folder, cfg)) {
        if (!byFolder.has(hdr.folder.URI)) {
          byFolder.set(hdr.folder.URI, []);
        }
        byFolder.get(hdr.folder.URI).push(hdr);
      }
    }
    for (const list of byFolder.values()) {
      try {
        await processFolder(list[0].folder, cfg, trigger, list);
      } catch (e) {
        console.error(e);
        await writeLog(cfg, [`[${trigger}] ERROR ${e.message}`]);
      }
    }
  }

  /* ---------- Automatic triggers ---------- */

  const seenNew = new Set();
  function queueNewMail(hdr) {
    // Only genuinely new mail, and only once: a move or copy raises the event again.
    if (!(hdr.flags & Ci.nsMsgMessageFlags.New) || seenNew.has(hdr.messageId)) {
      return;
    }
    seenNew.add(hdr.messageId);
    pendingNew.set(hdrKey(hdr), hdr);
    clearTimeout(flushTimer);
    flushTimer = setTimeout(() => {
      const batch = [...pendingNew.values()];
      pendingNew.clear();
      enqueue(() => runMessages(batch, "newMail"));
    }, 1000);
  }

  const folderListener = {
    // Arrives before junk classification.
    msgAdded(hdr) {
      if (config?.triggers.newMailTiming === "before") {
        queueNewMail(hdr);
      }
    },
    // Arrives after junk classification.
    msgsClassified(hdrs) {
      if (config?.triggers.newMailTiming === "after") {
        hdrs.forEach(queueNewMail);
      }
    },
  };

  const originalFilterBatch = MessageArchiver.prototype.filterBatch;
  function patchedFilterBatch() {
    const batch = this._currentBatch;
    if (!config?.triggers.archive) {
      originalFilterBatch.call(this);
      return;
    }
    // Ours runs before the archive move, then Thunderbird carries on.
    enqueue(() => runMessages(batch.messages, "archive")).finally(() => originalFilterBatch.call(this));
  }
  MessageArchiver.prototype.filterBatch = patchedFilterBatch;

  const originalFilterSent = MessageSend.prototype._filterSentMessage;
  function patchedFilterSent() {
    if (config?.triggers.sent) {
      const finish = this.onStopOperation;
      const folderUri = this._folderUri;
      const messageKey = this._messageKey;
      this.onStopOperation = (status) => {
        this.onStopOperation = finish;
        enqueue(async () => {
          const hdr = existingFolder(folderUri)?.getMsgHdr(messageKey);
          if (hdr) {
            await runMessages([hdr], "sent");
          }
        }).finally(() => finish.call(this, status));
      };
    }
    return originalFilterSent.call(this);
  }
  MessageSend.prototype._filterSentMessage = patchedFilterSent;

  function configure(newConfig) {
    config = newConfig;
    const { newMail, periodic, periodMinutes } = config.triggers;

    if (newMail && !newMailListening) {
      MailServices.mfn.addListener(
        folderListener,
        MailServices.mfn.msgAdded | MailServices.mfn.msgsClassified
      );
      newMailListening = true;
    } else if (!newMail && newMailListening) {
      MailServices.mfn.removeListener(folderListener);
      newMailListening = false;
    }

    const minutes = periodic ? Math.max(1, Number(periodMinutes) || 10) : 0;
    if (minutes !== periodicMinutes) {
      clearInterval(periodicTimer);
      periodicMinutes = minutes;
      let busy = false;
      periodicTimer = minutes
        ? setInterval(() => {
            if (!busy) {
              busy = true;
              enqueue(() => runFolders(config, "periodic")).finally(() => (busy = false));
            }
          }, minutes * 60000)
        : null;
    }
  }

  /* ---------- New, renamed, moved and deleted folders ---------- */

  const changeListeners = new Set();
  const within = (uri, folder) => uri === folder || uri.startsWith(`${folder}/`);
  const uriPath = (uri) => {
    const path = uri.split("/").slice(3).join("/");
    try {
      return decodeURIComponent(path);
    } catch (e) {
      return path;
    }
  };

  // Copies already made to a moved folder must still count as made.
  async function moveHistory(from, to) {
    await loadHistory();
    let touched = false;
    history = new Set(
      [...history].map((key) => {
        const copy = `copy:${from}`;
        if (key.startsWith(`${copy}|`) || key.startsWith(`${copy}/`)) {
          touched = true;
          return `copy:${to}${key.slice(copy.length)}`;
        }
        return key;
      })
    );
    if (touched) {
      await saveHistory();
    }
  }

  // kind: "moved" (includes renamed), "trashed" or "deleted". newFolder is
  // where the folder is now, if it still exists.
  function folderChanged(oldUri, newFolder) {
    let kind = "deleted";
    if (newFolder) {
      kind = newFolder.isSpecialFolder(Ci.nsMsgFolderFlags.Trash, true) ? "trashed" : "moved";
    }
    const change = {
      kind,
      from: oldUri,
      to: newFolder?.URI ?? "",
      name: uriPath(oldUri),
      newName: newFolder ? folderPath(newFolder) : "",
    };
    // Queued ahead of any later run, so history is up to date when it starts.
    enqueue(async () => {
      if (kind === "moved") {
        await moveHistory(change.from, change.to);
      }
      const used =
        config &&
        [...config.folders, ...config.rules.flatMap((r) => r.actions.map((a) => a.value))].some((v) =>
          within(String(v), change.from)
        );
      if (used) {
        const what = {
          moved: `is now "${change.newName}"; the settings were updated`,
          trashed: "was moved to Trash; the settings still name the old folder",
          deleted: "was deleted; the settings still name it",
        }[kind];
        await writeLog(config, [`[folders] "${change.name}" ${what}`]);
      }
    });
    changeListeners.forEach((listener) => listener(change));
  }

  // Nothing in the settings changes; an open window just relists the folders.
  const folderAdded = () => changeListeners.forEach((listener) => listener({ kind: "added" }));

  const structureListener = {
    folderAdded,
    folderRenamed(oldFolder, newFolder) {
      folderChanged(oldFolder.URI, newFolder);
    },
    folderMoveCopyCompleted(isMove, folder, newParent) {
      if (isMove) {
        folderChanged(folder.URI, newParent.getChildNamed(folder.name));
      } else {
        folderAdded();
      }
    },
    folderDeleted(folder) {
      folderChanged(folder.URI, null);
    },
  };
  MailServices.mfn.addListener(
    structureListener,
    MailServices.mfn.folderAdded |
      MailServices.mfn.folderRenamed |
      MailServices.mfn.folderMoveCopyCompleted |
      MailServices.mfn.folderDeleted
  );

  /* ---------- Closing with unsaved changes ---------- */

  const guarded = new Map(); // window -> { windowId, unsaved, original, handler }
  const closeListeners = new Set();

  function askToClose(win, state, quitting, restart = false) {
    win.focus();
    closeListeners.forEach((listener) => listener({ windowId: state.windowId, quitting, restart }));
  }

  // Thunderbird calls a popup's onclose for the title bar button, Alt+F4 and
  // Ctrl+W; returning false keeps the window open while the page asks.
  function setUnsaved(win, windowId, unsaved) {
    let state = guarded.get(win);
    if (!state) {
      if (!unsaved) {
        return;
      }
      state = { windowId, original: win.onclose };
      state.handler = function (event) {
        // With nobody left to ask, never trap the window.
        if (state.unsaved && closeListeners.size) {
          askToClose(win, state, false);
          return false;
        }
        return state.original ? state.original.call(this, event) : true;
      };
      win.onclose = state.handler;
      win.addEventListener("unload", () => guarded.delete(win), { once: true });
      guarded.set(win, state);
    }
    state.unsaved = unsaved;
  }

  const quitObserver = {
    observe(subject, topic, data) {
      const cancel = subject.QueryInterface(Ci.nsISupportsPRBool);
      if (cancel.data || !closeListeners.size) {
        return;
      }
      for (const [win, state] of guarded) {
        if (!win.closed && state.unsaved) {
          cancel.data = true;
          askToClose(win, state, true, data === "restart");
          return;
        }
      }
    },
  };
  Services.obs.addObserver(quitObserver, "quit-application-requested");

  // Carries on with a quit that was held, letting others object as usual.
  function quit(restart) {
    const cancel = Cc["@mozilla.org/supports-PRBool;1"].createInstance(Ci.nsISupportsPRBool);
    Services.obs.notifyObservers(cancel, "quit-application-requested", restart ? "restart" : null);
    if (!cancel.data) {
      const { eAttemptQuit, eRestart } = Ci.nsIAppStartup;
      Services.startup.quit(restart ? eAttemptQuit | eRestart : eAttemptQuit);
    }
    return !cancel.data;
  }

  /* ---------- Data for the window ---------- */

  function getFolders() {
    const accounts = [];
    for (const account of MailServices.accounts.accounts) {
      const server = account.incomingServer;
      if (!server) {
        continue;
      }
      const folders = [];
      const walk = (parent, depth) => {
        for (const folder of parent.subFolders) {
          if (!folder.getFlag(Ci.nsMsgFolderFlags.Virtual)) {
            folders.push({
              uri: folder.URI,
              name: folder.localizedName ?? folder.prettyName,
              path: folderPath(folder),
              depth,
              canFile: folder.canFileMessages,
            });
          }
          walk(folder, depth + 1);
        }
      };
      walk(server.rootFolder, 0);
      accounts.push({ name: server.prettyName, type: server.type, folders });
    }
    return accounts;
  }

  // The log as an nsIFile, created empty if nothing has been written yet.
  async function logFile() {
    if (!(await IOUtils.exists(LOG_PATH))) {
      await IOUtils.writeUTF8(LOG_PATH, "");
    }
    const file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
    file.initWithPath(LOG_PATH);
    return file;
  }

  async function openLog() {
    const file = await logFile();
    if (Services.appinfo.OS !== "WINNT") {
      file.launch(); // whatever the system opens .log files with
      return;
    }
    const notepad = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
    notepad.initWithPath(PathUtils.join(Services.env.get("SystemRoot") || "C:\\Windows", "System32", "notepad.exe"));
    if (!notepad.exists()) {
      file.launch(); // whatever the system opens .log files with
      return;
    }
    const process = Cc["@mozilla.org/process/util;1"].createInstance(Ci.nsIProcess);
    process.init(notepad);
    process.runwAsync([file.path], 1);
  }

  return {
    setUnsaved,
    quit,
    onCloseRequested(listener) {
      closeListeners.add(listener);
      return () => closeListeners.delete(listener);
    },
    onFolderChanged(listener) {
      changeListeners.add(listener);
      return () => changeListeners.delete(listener);
    },
    openLog,
    getFolders,
    getTags: () => MailServices.tags.getAllTags().map((t) => ({ key: t.key, name: t.tag })),
    configure,
    runManual: (cfg) => enqueue(() => runFolders(cfg, "manual")),
    readLog: async () => IOUtils.readUTF8(LOG_PATH).catch(() => ""),
    clearLog: async () => IOUtils.remove(LOG_PATH, { ignoreAbsent: true }),
    async showLogFile() {
      (await logFile()).reveal();
    },
    shutdown() {
      shuttingDown = true;
      clearInterval(periodicTimer);
      clearTimeout(flushTimer);
      MailServices.mfn.removeListener(structureListener);
      Services.obs.removeObserver(quitObserver, "quit-application-requested");
      for (const [win, state] of guarded) {
        if (win.onclose === state.handler) {
          win.onclose = state.original;
        }
      }
      guarded.clear();
      if (newMailListening) {
        MailServices.mfn.removeListener(folderListener);
      }
      if (MessageArchiver.prototype.filterBatch === patchedFilterBatch) {
        MessageArchiver.prototype.filterBatch = originalFilterBatch;
      }
      if (MessageSend.prototype._filterSentMessage === patchedFilterSent) {
        MessageSend.prototype._filterSentMessage = originalFilterSent;
      }
    },
  };
}
