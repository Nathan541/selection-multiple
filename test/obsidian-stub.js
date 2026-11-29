"use strict";
// Faux module « obsidian » : juste assez pour charger le module et tester sa logique sans Obsidian.

const Module = require("node:module");

class TAbstractFile {
  constructor(path) {
    this.path = path;
    this.name = path.includes("/") ? path.slice(path.lastIndexOf("/") + 1) : path;
  }
}
class TFolder extends TAbstractFile {
  constructor(path) {
    super(path);
    this.children = [];
  }
}
class TFile extends TAbstractFile {
  constructor(path) {
    super(path);
    const d = this.name.lastIndexOf(".");
    this.basename = d > 0 ? this.name.slice(0, d) : this.name;
    this.extension = d > 0 ? this.name.slice(d + 1) : "";
  }
}
class Base {
  constructor(app) {
    this.app = app;
  }
}
const notices = [];

const stub = {
  TAbstractFile,
  TFile,
  TFolder,
  Plugin: Base,
  Modal: Base,
  SuggestModal: Base,
  AbstractInputSuggest: Base,
  Menu: Base,
  Platform: { isMobile: false },
  Notice: class {
    constructor(msg) {
      notices.push(msg);
    }
  },
  setIcon() {},
  normalizePath: (p) => p.replace(/\/+/g, "/").replace(/^\/|\/$/g, ""),
  parseLinktext(link) {
    const i = link.indexOf("#");
    return i === -1 ? { path: link, subpath: "" } : { path: link.slice(0, i), subpath: link.slice(i) };
  },
  // YAML très simple : « clé: valeur » et « clé: [a, b] ».
  parseYaml(text) {
    const out = {};
    for (const line of text.split("\n")) {
      const m = /^(\w+):\s*(.*)$/.exec(line);
      if (!m) continue;
      const v = m[2].trim();
      out[m[1]] = v.startsWith("[") && !v.startsWith("[[") ? v.slice(1, -1).split(",").map((x) => x.trim()).filter(Boolean) : v;
    }
    return out;
  },
  notices
};

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "obsidian") return stub;
  return originalLoad.call(this, request, parent, isMain);
};

module.exports = stub;
