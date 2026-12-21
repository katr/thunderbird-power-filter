/* This Source Code Form is subject to the terms of the Mozilla Public License,
 * v. 2.0. If a copy of the MPL was not distributed with this file, You can
 * obtain one at https://mozilla.org/MPL/2.0/.
 * Copyright (c) 2026 KATR Software Inc. */

"use strict";

// Version 1.0 kept one set of criteria with one set of actions. Version 1.1
// keeps a list of rules, each with its own conditions and actions.
// Raise this when the disclaimer text changes, so everyone is asked again.
const DISCLAIMER_VERSION = 1;

function migrate(config) {
  if (!config || config.rules) {
    return config;
  }
  const { matchMode = "any", terms = [], actions = [], ...rest } = config;
  const copy = () => actions.map((a) => ({ ...a }));
  let rules;
  if (matchMode === "everything") {
    rules = [{ conditions: [{ attrib: "any", op: "", value: "", header: "" }], actions: copy() }];
  } else if (matchMode === "all") {
    rules = [{ conditions: terms, actions: copy() }];
  } else {
    rules = terms.map((t) => ({ conditions: [t], actions: copy() }));
  }
  return { ...rest, rules };
}

// Points every reference to the folder "from", or to a folder inside it, at
// "to". Changes config in place and reports whether anything changed.
function remapFolders(config, from, to) {
  let changes = false;
  const remap = (uri) => {
    if (typeof uri === "string" && (uri === from || uri.startsWith(`${from}/`))) {
      changes = true;
      return to + uri.slice(from.length);
    }
    return uri;
  };
  config.folders = (config.folders ?? []).map(remap);
  // Version 1.0 settings kept one set of actions beside the rules.
  const actions = [...(config.actions ?? []), ...(config.rules ?? []).flatMap((r) => r.actions)];
  for (const action of actions) {
    if (action.type === "move" || action.type === "copy") {
      action.value = remap(action.value);
    }
  }
  return changes;
}
