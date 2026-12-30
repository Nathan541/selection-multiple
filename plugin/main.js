/*
 * Sélection multiple : module Obsidian qui ajoute un mode de sélection multiple à l'explorateur de fichiers.
 *
 * Entrée : « Sélectionner » dans le menu d'un fichier ou d'un dossier (appui long sur mobile, clic droit sur ordinateur),
 * ou la commande « Activer la sélection dans l'explorateur ».
 * En mode sélection : un clic entoure l'élément, compteur et barre d'actions en bas de l'explorateur.
 * La sélection est aussi celle d'Obsidian : elle se glisse et se dépose dans un dossier.
 * Sortie : « Annuler » ou Échap.
 *
 * Fonctionne sur ordinateur et sur mobile : seulement l'API d'Obsidian, rien de Node ni d'Electron.
 */
"use strict";

const obsidian = require("obsidian");

const EXPLORER_SOURCE = "file-explorer-context-menu";
const ROW_SELECTOR = ".tree-item-self[data-path]";
const FOLD_SELECTOR = ".collapse-icon, .nav-folder-collapse-indicator";
const EDITABLE_SELECTOR = "input, textarea, select, [contenteditable='true']";
const MAX_OPEN = 20;

// ---------------------------------------------------------------------------
// Fonctions pures (testées sans Obsidian)
// ---------------------------------------------------------------------------

function parentOf(p) {
  const i = p.lastIndexOf("/");
  return i === -1 ? "/" : p.slice(0, i);
}

function nameOf(p) {
  const i = p.lastIndexOf("/");
  return i === -1 ? p : p.slice(i + 1);
}

function joinPath(dir, name) {
  return !dir || dir === "/" ? name : `${dir}/${name}`;
}

// p est-il à l'intérieur du dossier folder (sans être folder lui-même) ?
function isInside(p, folder) {
  if (folder === "/") return p !== "/";
  return p.startsWith(folder + "/");
}

// Retire les chemins déjà couverts par un dossier sélectionné. Garde l'ordre d'origine.
function topLevel(paths) {
  const list = [...new Set(paths)];
  return list.filter((p) => !list.some((q) => q !== p && isInside(p, q)));
}

function splitExt(name) {
  const d = name.lastIndexOf(".");
  return d > 0 ? [name.slice(0, d), name.slice(d)] : [name, ""];
}

// « Note.md » -> « Note 1.md », « Note 2.md »… comme le fait Obsidian.
function copyPath(path, exists) {
  const dir = parentOf(path);
  const [base, ext] = splitExt(nameOf(path));
  for (let n = 1; n < 10000; n++) {
    const candidate = joinPath(dir, `${base} ${n}${ext}`);
    if (!exists(candidate)) return candidate;
  }
  throw new Error("aucun nom libre");
}

// Fichiers Google (Docs, Sheets, Slides, Forms, Drawings) affichés par « Liens fichiers Google » ou Google Drive.
const GOOGLE_EXTENSIONS = new Set(["gdoc", "gsheet", "gslides", "gform", "gdraw"]);

function isGoogleFile(file) {
  return !!file && typeof file.extension === "string" && GOOGLE_EXTENSIONS.has(file.extension.toLowerCase());
}

function plural(n, one, many) {
  return `${n} ${n > 1 ? many : one}`;
}

// Contrôle et nettoie un tag saisi. Renvoie { tag } ou { error }.
function normalizeTag(raw) {
  const t = String(raw == null ? "" : raw)
    .trim()
    .replace(/^#+/, "")
    .replace(/\s+/g, "-");
  if (!t) return { error: "Saisissez un tag." };
  if (/[^\p{L}\p{N}\p{M}\p{Extended_Pictographic}_\-/‍️]/u.test(t)) {
    return { error: "Un tag ne contient que des lettres, des chiffres, _, - et /." };
  }
  if (t.startsWith("/") || t.endsWith("/") || t.includes("//")) {
    return { error: "Le / sépare deux niveaux, par exemple projet/client." };
  }
  if (/^[\p{N}/_-]+$/u.test(t)) return { error: "Un tag doit contenir au moins une lettre." };
  return { tag: t };
}

function cleanTag(s) {
  return String(s).trim().replace(/^#+/, "");
}

function toList(v) {
  if (v == null || v === "") return [];
  if (Array.isArray(v)) return v.filter((x) => x != null && x !== "");
  if (typeof v === "string") return v.split(/[,\s]+/).filter(Boolean);
  return [v];
}

function tagKey(fm) {
  return Object.keys(fm).find((k) => k.toLowerCase() === "tags") || Object.keys(fm).find((k) => k.toLowerCase() === "tag");
}

function fmTags(fm) {
  if (!fm) return [];
  const key = tagKey(fm);
  return key ? toList(fm[key]).map(cleanTag).filter(Boolean) : [];
}

// Ajoute le tag aux propriétés (objet modifié en place). Renvoie true si quelque chose a changé.
function addTag(fm, tag) {
  const key = tagKey(fm) || "tags";
  const list = fmTags(fm);
  if (list.some((t) => t.toLowerCase() === tag.toLowerCase())) return false;
  list.push(tag);
  fm[key] = list;
  return true;
}

function removeTag(fm, tag) {
  const key = tagKey(fm);
  if (!key) return false;
  const list = fmTags(fm);
  const kept = list.filter((t) => t.toLowerCase() !== tag.toLowerCase());
  if (kept.length === list.length) return false;
  if (kept.length) fm[key] = kept;
  else delete fm[key];
  return true;
}

function propertyKey(fm, name) {
  if (Object.prototype.hasOwnProperty.call(fm, name)) return name;
  return Object.keys(fm).find((k) => k.toLowerCase() === name.toLowerCase());
}

const LIST_TYPES = new Set(["multitext", "tags", "aliases"]);

// Convertit la valeur saisie selon le type de la propriété. Renvoie { value } , { list } ou { error }.
function parseValue(raw, type) {
  const s = String(raw == null ? "" : raw).trim();
  if (LIST_TYPES.has(type)) return { list: s.split(",").map((x) => x.trim()).filter(Boolean) };
  if (s === "") return { value: null };
  if (type === "number") {
    const n = Number(s.replace(",", "."));
    return Number.isFinite(n) ? { value: n } : { error: "Saisissez un nombre." };
  }
  if (type === "checkbox") {
    if (/^(true|vrai|oui|1)$/i.test(s)) return { value: true };
    if (/^(false|faux|non|0)$/i.test(s)) return { value: false };
    return { error: "Saisissez oui ou non." };
  }
  if (!type) {
    if (/^-?\d+([.,]\d+)?$/.test(s)) return { value: Number(s.replace(",", ".")) };
    if (/^(true|false)$/i.test(s)) return { value: s.toLowerCase() === "true" };
  }
  return { value: s };
}

// Applique la valeur (objet modifié en place). Une liste s'ajoute aux valeurs existantes.
function applyProperty(fm, name, parsed) {
  const key = propertyKey(fm, name) || name;
  if (parsed.list) {
    const current = toList(fm[key]);
    const seen = new Set(current.map((x) => String(x)));
    const next = current.slice();
    for (const v of parsed.list) {
      if (!seen.has(v)) {
        seen.add(v);
        next.push(v);
      }
    }
    if (Object.prototype.hasOwnProperty.call(fm, key) && next.length === current.length && Array.isArray(fm[key])) return false;
    fm[key] = next;
    return true;
  }
  if (Object.prototype.hasOwnProperty.call(fm, key) && fm[key] === parsed.value) return false;
  fm[key] = parsed.value;
  return true;
}

function removeProperty(fm, name) {
  const key = propertyKey(fm, name);
  if (key === undefined) return false;
  delete fm[key];
  return true;
}

function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

// Fusionne les propriétés de other dans target. Les listes s'additionnent ; en cas de conflit, target gagne.
// Renvoie la liste des propriétés en conflit.
function mergeFrontmatter(target, other) {
  const conflicts = [];
  for (const [k, v] of Object.entries(other || {})) {
    const key = propertyKey(target, k);
    if (key === undefined) {
      target[k] = v;
      continue;
    }
    const cur = target[key];
    if (same(cur, v) || v == null || v === "") continue;
    if (cur == null || cur === "") {
      target[key] = v;
      continue;
    }
    if (Array.isArray(cur) || Array.isArray(v)) {
      const merged = toList(cur).slice();
      for (const x of toList(v)) if (!merged.some((y) => same(y, x))) merged.push(x);
      target[key] = merged;
      continue;
    }
    conflicts.push(key);
  }
  return conflicts;
}

const FM_RE = /^---\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/;

function splitFrontmatter(text) {
  const m = FM_RE.exec(text);
  if (!m) return { yaml: null, body: text };
  return { yaml: m[1] || "", body: text.slice(m[0].length) };
}

// Titre utilisable comme cible de lien (#, |, [, ], ^ interdits).
function safeHeading(s) {
  const h = String(s).replace(/[#|[\]^\\]/g, " ").replace(/\s+/g, " ").trim();
  return h || "Note";
}

// Applique des remplacements [{ start, end, text, original }] du dernier au premier.
// Un remplacement dont le texte d'origine ne correspond plus est ignoré.
function applyEdits(text, edits) {
  let out = text;
  let applied = 0;
  for (const e of edits.slice().sort((a, b) => b.start - a.start)) {
    if (e.original !== undefined && out.slice(e.start, e.end) !== e.original) continue;
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
    applied++;
  }
  return { text: out, applied };
}

// Le lien d'origine porte-t-il un texte affiché choisi par l'auteur ?
function hasExplicitAlias(original) {
  if (/^!?\[\[[^\]]*\|/.test(original)) return true;
  return /^!?\[(?!\[)/.test(original);
}

function replaceInValues(value, from, to) {
  if (typeof value === "string") return value.split(from).join(to);
  if (Array.isArray(value)) return value.map((v) => replaceInValues(v, from, to));
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = replaceInValues(v, from, to);
    return out;
  }
  return value;
}

// ---------------------------------------------------------------------------
// Fenêtres
// ---------------------------------------------------------------------------

let uid = 0;
function nextId(prefix) {
  uid += 1;
  return `ms-${prefix}-${uid}`;
}

function isSuggestOpen() {
  return !!document.querySelector(".suggestion-container");
}

// Champ texte avec libellé, aide et message d'erreur reliés pour les lecteurs d'écran.
function field(parent, { label, hint, placeholder, value }) {
  const wrap = parent.createDiv({ cls: "ms-field" });
  const id = nextId("input");
  const hintId = nextId("hint");
  const errId = nextId("err");
  wrap.createEl("label", { text: label, attr: { for: id }, cls: "ms-label" });
  const input = wrap.createEl("input", {
    type: "text",
    cls: "ms-input",
    attr: { id, placeholder: placeholder || "", autocomplete: "off", autocapitalize: "off", spellcheck: "false", "aria-describedby": `${hintId} ${errId}` }
  });
  if (value) input.value = value;
  const hintEl = wrap.createDiv({ cls: "ms-hint", text: hint || "", attr: { id: hintId } });
  const errEl = wrap.createDiv({ cls: "ms-error", attr: { id: errId, role: "alert" } });
  const setError = (msg) => {
    errEl.setText(msg || "");
    if (msg) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
  };
  input.addEventListener("input", () => setError(""));
  return { input, hintEl, setError };
}

function footer(modal, buttons) {
  const bar = modal.contentEl.createDiv({ cls: "modal-button-container ms-buttons" });
  const els = [];
  for (const b of buttons) {
    const btn = bar.createEl("button", { text: b.text, attr: { type: "button" } });
    if (b.cta) btn.addClass("mod-cta");
    if (b.warning) btn.addClass("mod-warning");
    btn.addEventListener("click", b.onClick);
    els.push(btn);
  }
  return els;
}

class ListSuggest extends obsidian.AbstractInputSuggest {
  constructor(app, input, getItems) {
    super(app, input);
    this.inputEl = input;
    this.getItems = getItems;
  }
  getSuggestions(query) {
    const q = query.trim().replace(/^#/, "").toLowerCase();
    const items = this.getItems();
    const starts = items.filter((x) => x.toLowerCase().startsWith(q));
    const contains = items.filter((x) => !x.toLowerCase().startsWith(q) && x.toLowerCase().includes(q));
    return starts.concat(contains).slice(0, 50);
  }
  renderSuggestion(value, el) {
    el.setText(value);
  }
  selectSuggestion(value) {
    this.inputEl.value = value;
    this.inputEl.dispatchEvent(new Event("input"));
    this.close();
  }
}

class ConfirmModal extends obsidian.Modal {
  constructor(app, { title, lines, confirmText, warning }, onConfirm) {
    super(app);
    this.opts = { title, lines, confirmText, warning };
    this.onConfirm = onConfirm;
  }
  onOpen() {
    const { title, lines, confirmText, warning } = this.opts;
    this.setTitle(title);
    for (const l of lines) {
      if (Array.isArray(l)) {
        const ul = this.contentEl.createEl("ul", { cls: "ms-list" });
        for (const item of l) ul.createEl("li", { text: item });
      } else this.contentEl.createEl("p", { text: l });
    }
    const [cancel] = footer(this, [
      { text: "Annuler", onClick: () => this.close() },
      {
        text: confirmText,
        cta: !warning,
        warning,
        onClick: () => {
          this.close();
          this.onConfirm();
        }
      }
    ]);
    // Action destructive : le focus part sur « Annuler ».
    if (warning) window.setTimeout(() => cancel.focus(), 0);
  }
  onClose() {
    this.contentEl.empty();
  }
}

class TagModal extends obsidian.Modal {
  constructor(app, { mode, count, tags }, onSubmit) {
    super(app);
    this.mode = mode;
    this.count = count;
    this.tags = tags;
    this.onSubmit = onSubmit;
  }
  onOpen() {
    const add = this.mode === "add";
    this.setTitle(add ? "Ajouter un tag" : "Retirer un tag");
    const f = field(this.contentEl, {
      label: "Tag",
      placeholder: add ? "projet/client" : "",
      hint: add ? "Sans #. Le / crée un tag imbriqué, par exemple projet/client." : "Seuls les tags des propriétés sont retirés, pas ceux écrits dans le texte."
    });
    new ListSuggest(this.app, f.input, () => this.tags);
    const submit = () => {
      const r = normalizeTag(f.input.value);
      if (r.error) {
        f.setError(r.error);
        f.input.focus();
        return;
      }
      if (!add && !this.tags.some((t) => t.toLowerCase() === r.tag.toLowerCase())) {
        f.setError("Aucune note sélectionnée n'a ce tag dans ses propriétés.");
        return;
      }
      this.close();
      this.onSubmit(r.tag);
    };
    f.input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing && !isSuggestOpen()) {
        e.preventDefault();
        submit();
      }
    });
    footer(this, [
      { text: "Annuler", onClick: () => this.close() },
      { text: `${add ? "Ajouter à" : "Retirer de"} ${plural(this.count, "note", "notes")}`, cta: true, onClick: submit }
    ]);
    window.setTimeout(() => f.input.focus(), 0);
  }
  onClose() {
    this.contentEl.empty();
  }
}

const TYPE_LABELS = {
  text: "Texte",
  multitext: "Liste",
  tags: "Tags",
  aliases: "Alias",
  number: "Nombre",
  checkbox: "Case à cocher",
  date: "Date",
  datetime: "Date et heure"
};

class PropertyModal extends obsidian.Modal {
  constructor(app, { count, names, typeOf }, onSubmit) {
    super(app);
    this.count = count;
    this.names = names;
    this.typeOf = typeOf;
    this.onSubmit = onSubmit;
  }
  onOpen() {
    this.setTitle("Définir une propriété");
    const name = field(this.contentEl, { label: "Nom", placeholder: "statut", hint: "Une propriété existante ou une nouvelle." });
    const value = field(this.contentEl, { label: "Valeur", placeholder: "", hint: "Laissez vide pour une propriété sans valeur." });
    new ListSuggest(this.app, name.input, () => this.names);
    const updateHint = () => {
      const type = this.typeOf(name.input.value.trim());
      let hint = "Laissez vide pour une propriété sans valeur.";
      if (LIST_TYPES.has(type)) hint = "Liste : séparez les valeurs par des virgules. Elles s'ajoutent aux valeurs déjà présentes.";
      else if (type === "number") hint = "Nombre.";
      else if (type === "checkbox") hint = "Case à cocher : oui ou non.";
      else if (type === "date") hint = "Date au format AAAA-MM-JJ.";
      else if (type === "datetime") hint = "Date et heure au format AAAA-MM-JJTHH:MM.";
      value.hintEl.setText((type && TYPE_LABELS[type] && !hint.startsWith(TYPE_LABELS[type]) ? `${TYPE_LABELS[type]}. ` : "") + hint);
    };
    name.input.addEventListener("input", updateHint);
    const read = () => {
      const n = name.input.value.trim();
      if (!n) {
        name.setError("Saisissez le nom de la propriété.");
        name.input.focus();
        return null;
      }
      return n;
    };
    const apply = () => {
      const n = read();
      if (!n) return;
      const parsed = parseValue(value.input.value, this.typeOf(n));
      if (parsed.error) {
        value.setError(parsed.error);
        value.input.focus();
        return;
      }
      this.close();
      this.onSubmit({ name: n, parsed });
    };
    const remove = () => {
      const n = read();
      if (!n) return;
      this.close();
      this.onSubmit({ name: n, remove: true });
    };
    for (const f of [name, value]) {
      f.input.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.isComposing && !isSuggestOpen()) {
          e.preventDefault();
          if (f === name) value.input.focus();
          else apply();
        }
      });
    }
    footer(this, [
      { text: "Retirer la propriété", warning: true, onClick: remove },
      { text: `Appliquer à ${plural(this.count, "note", "notes")}`, cta: true, onClick: apply }
    ]);
    window.setTimeout(() => name.input.focus(), 0);
  }
  onClose() {
    this.contentEl.empty();
  }
}

class MergeModal extends obsidian.Modal {
  constructor(app, notes, onSubmit) {
    super(app);
    this.notes = notes;
    this.onSubmit = onSubmit;
  }
  onOpen() {
    this.setTitle(`Fusionner ${this.notes.length} notes`);
    const fs = this.contentEl.createEl("fieldset", { cls: "ms-radios" });
    fs.createEl("legend", { text: "Note principale, qui reçoit le contenu des autres" });
    const group = nextId("merge");
    let chosen = this.notes[0];
    this.notes.forEach((note, i) => {
      const id = nextId("radio");
      const row = fs.createDiv({ cls: "ms-radio" });
      const input = row.createEl("input", { type: "radio", attr: { id, name: group } });
      if (i === 0) input.checked = true;
      input.addEventListener("change", () => {
        if (input.checked) chosen = note;
      });
      const label = row.createEl("label", { attr: { for: id } });
      label.createSpan({ text: note.basename, cls: "ms-radio-name" });
      if (note.parent && note.parent.path !== "/") label.createSpan({ text: note.parent.path, cls: "ms-radio-path" });
    });
    this.contentEl.createEl("p", {
      cls: "ms-hint",
      text:
        "Le texte des autres notes est ajouté à la fin, sous un titre à leur nom. Leurs propriétés sont réunies. Les liens vers elles pointent vers la note principale. Elles vont ensuite à la corbeille."
    });
    footer(this, [
      { text: "Annuler", onClick: () => this.close() },
      {
        text: "Fusionner",
        cta: true,
        onClick: () => {
          this.close();
          this.onSubmit(chosen, this.notes.filter((n) => n !== chosen));
        }
      }
    ]);
  }
  onClose() {
    this.contentEl.empty();
  }
}

class FolderSuggestModal extends obsidian.SuggestModal {
  constructor(app, folders, count, onChoose) {
    super(app);
    this.folders = folders;
    this.onChoose = onChoose;
    this.setPlaceholder(`Déplacer ${plural(count, "élément", "éléments")} vers…`);
    this.setInstructions([
      { command: "↑↓", purpose: "parcourir" },
      { command: "↵", purpose: "déplacer" },
      { command: "échap", purpose: "annuler" }
    ]);
    this.emptyStateText = "Aucun dossier ne correspond.";
  }
  label(folder) {
    return folder.path === "/" ? "Racine du coffre" : folder.path;
  }
  getSuggestions(query) {
    const q = query.trim();
    let res;
    if (!q) res = this.folders.map((folder) => ({ folder }));
    else {
      const fuzzy = obsidian.prepareFuzzySearch(q);
      res = this.folders
        .map((folder) => ({ folder, match: fuzzy(this.label(folder)) }))
        .filter((x) => x.match)
        .sort((a, b) => b.match.score - a.match.score);
    }
    const path = obsidian.normalizePath(q.replace(/^\/+|\/+$/g, ""));
    if (q && path && !/[\\:*?"<>|]/.test(path) && !this.app.vault.getAbstractFileByPath(path)) res.push({ create: path });
    return res;
  }
  renderSuggestion(item, el) {
    el.addClass("ms-folder-suggestion");
    const icon = el.createSpan({ cls: "ms-folder-icon", attr: { "aria-hidden": "true" } });
    if (item.create) {
      obsidian.setIcon(icon, "folder-plus");
      el.createSpan({ text: `Créer le dossier « ${item.create} »` });
    } else {
      obsidian.setIcon(icon, item.folder.path === "/" ? "vault" : "folder");
      if (item.match) obsidian.renderResults(el.createSpan(), this.label(item.folder), item.match);
      else el.createSpan({ text: this.label(item.folder) });
    }
  }
  onChooseSuggestion(item) {
    this.onChoose(item);
  }
}

// ---------------------------------------------------------------------------
// Module
// ---------------------------------------------------------------------------

class MultiSelectPlugin extends obsidian.Plugin {
  async onload() {
    this.selected = new Set();
    this.active = false;
    this.busy = false;
    this.anchorFolder = "/";
    this.lastPath = null;
    this.external = null;

    this.registerEvent(this.app.workspace.on("file-menu", (menu, file, source) => this.onFileMenu(menu, file, source)));
    this.registerEvent(this.app.workspace.on("files-menu", (menu, files, source) => this.onFilesMenu(menu, files, source)));

    this.addCommand({
      id: "activer",
      name: "Activer la sélection dans l'explorateur",
      callback: () => this.enter([])
    });
    this.addCommand({
      id: "actions",
      name: "Actions sur la sélection",
      checkCallback: (checking) => {
        if (!this.active) return false;
        if (!checking) this.showActionsMenu(null);
        return true;
      }
    });
    this.addCommand({
      id: "quitter",
      name: "Quitter la sélection",
      checkCallback: (checking) => {
        if (!this.active) return false;
        if (!checking) this.exit();
        return true;
      }
    });

    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => this.onRename(file, oldPath)));
    this.registerEvent(this.app.vault.on("delete", (file) => this.onDelete(file)));
    this.registerEvent(
      this.app.workspace.on("layout-change", () => {
        if (this.active && !this.external && !(this.view && this.view.containerEl && this.view.containerEl.isConnected)) this.exit();
      })
    );
    this.registerDomEvent(document, "keydown", (e) => this.onDocumentKeydown(e), true);
  }

  onunload() {
    this.exit();
  }

  // --- Menus d'Obsidian -----------------------------------------------------

  onFileMenu(menu, file, source) {
    if (source !== EXPLORER_SOURCE || !file || file.path === "/") return;
    if (!this.active || this.external) {
      menu.addItem((item) =>
        item
          .setTitle("Sélectionner")
          .setIcon("list-checks")
          .setSection("action")
          .onClick(() => this.enter([file.path]))
      );
      return;
    }
    const on = this.selected.has(file.path);
    menu.addItem((item) =>
      item
        .setTitle(on ? "Retirer de la sélection" : "Ajouter à la sélection")
        .setIcon(on ? "square" : "check-square")
        .setSection("action")
        .onClick(() => this.toggle(file.path))
    );
    menu.addItem((item) =>
      item
        .setTitle("Actions sur la sélection")
        .setIcon("list-checks")
        .setSection("action")
        .onClick(() => window.setTimeout(() => this.showActionsMenu(null), 50))
    );
  }

  // Sélection native d'Obsidian sur ordinateur (Maj ou Cmd + clic) : proposer de continuer dans ce mode.
  onFilesMenu(menu, files, source) {
    if (source !== EXPLORER_SOURCE || !files || !files.length) return;
    menu.addItem((item) =>
      item
        .setTitle("Sélection multiple…")
        .setIcon("list-checks")
        .setSection("action")
        .onClick(() => this.enter(files.map((f) => f.path).filter((p) => p !== "/")))
    );
  }

  // --- Entrée et sortie du mode ---------------------------------------------

  explorerView() {
    const leaf = this.app.workspace.getLeavesOfType("file-explorer")[0];
    return leaf ? { leaf, view: leaf.view } : null;
  }

  enter(paths) {
    if (this.external) {
      this.external = null;
      this.exit();
    }
    if (this.active) {
      for (const p of paths) this.selected.add(p);
      this.normalize();
      this.refresh();
      this.takeKeyboard();
      return;
    }
    const found = this.explorerView();
    if (!found || !found.view || !found.view.containerEl) {
      new obsidian.Notice("Ouvrez l'explorateur de fichiers pour sélectionner des éléments.");
      return;
    }
    if (!obsidian.Platform.isMobile) this.app.workspace.revealLeaf(found.leaf);
    this.view = found.view;
    this.leaf = found.leaf;
    this.container = found.view.containerEl;
    this.active = true;
    this.selected = new Set(paths);
    this.normalize();
    if (paths.length) {
      this.lastPath = paths[paths.length - 1];
      this.anchorFolder = parentOf(this.lastPath);
    }

    this.container.addClass("ms-mode");
    this.handlers = {
      click: (e) => this.onClick(e),
      contextmenu: (e) => this.onContextMenu(e),
      keydown: (e) => this.onContainerKeydown(e),
      dragstart: (e) => this.onDragStart(e)
    };
    // Écoute sur window, en capture : passe avant les autres modules qui écoutent le document
    // (par exemple « Liens fichiers Google », qui ouvre un Google Doc au toucher).
    for (const [type, fn] of Object.entries(this.handlers)) window.addEventListener(type, fn, true);

    this.observer = new MutationObserver(() => this.scheduleDecorate());
    this.observer.observe(this.container, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-path"] });

    this.buildBar();
    this.refresh();
    this.takeKeyboard();
    this.announce("Mode sélection. Touchez les éléments à sélectionner. Annuler ou Échap pour quitter.");
  }

  exit() {
    if (!this.active) return;
    this.active = false;
    const ext = this.external;
    this.external = null;
    if (this.observer) this.observer.disconnect();
    this.observer = null;
    if (this.frame) window.cancelAnimationFrame(this.frame);
    this.frame = 0;
    if (this.container) {
      for (const [type, fn] of Object.entries(this.handlers || {})) window.removeEventListener(type, fn, true);
      this.container.removeClass("ms-mode");
      this.container.querySelectorAll(ROW_SELECTOR).forEach((el) => {
        el.removeClass("ms-selected", "ms-included");
        el.removeAttribute("aria-selected");
      });
    }
    // Plus rien n'est entouré en sortant : Supprimer ne vise pas le dernier élément touché.
    const tree = this.tree();
    if (tree) {
      tree.clearSelectedDoms();
      tree.setFocusedItem(null, false);
    }
    if (this.dragged) window.clearTimeout(this.dragged.timer);
    this.dragged = null;
    if (this.bar) this.bar.remove();
    this.bar = null;
    this.selected = new Set();
    this.lastPath = null;
    this.container = null;
    this.view = null;
    this.leaf = null;
    if (ext && ext.onDone) {
      try {
        ext.onDone();
      } catch (err) {
        console.error("[Sélection multiple]", err);
      }
    }
  }

  // --- Pour les autres modules ------------------------------------------------

  // Applique une action de la sélection multiple à des chemins choisis ailleurs (par exemple dans
  // « Index du coffre »), sans passer par l'explorateur. action : "menu", "move", "tag" ou "trash".
  // onDone est appelé quand l'action a vidé la sélection (déplacement, corbeille, fusion).
  actOn(paths, action, anchor, onDone) {
    if (this.busy) return false;
    if (this.active) {
      // Sortie silencieuse : la sélection précédente est remplacée, pas terminée.
      this.external = null;
      this.exit();
    }
    this.active = true;
    this.external = { onDone };
    this.selected = new Set(paths || []);
    this.normalize();
    this.lastPath = null;
    if (!this.selected.size) {
      this.exit();
      new obsidian.Notice("Aucun élément sélectionné.");
      return false;
    }
    if (action === "move") this.moveFlow();
    else if (action === "tag") this.tagFlow("add");
    else if (action === "trash") this.deleteFlow();
    else this.showActionsMenu(anchor);
    return true;
  }

  // --- Barre d'actions ------------------------------------------------------

  buildBar() {
    const bar = this.container.createDiv({ cls: "ms-bar", attr: { role: "region", "aria-label": "Sélection multiple" } });
    const head = bar.createDiv({ cls: "ms-bar-head" });
    const status = head.createDiv({ cls: "ms-status", attr: { role: "status", "aria-live": "polite", "aria-atomic": "true" } });
    this.countEl = status.createDiv({ cls: "ms-count" });
    this.detailEl = status.createDiv({ cls: "ms-detail" });
    this.liveEl = status.createDiv({ cls: "ms-sr-only" });
    const cancel = head.createEl("button", { cls: "ms-cancel", text: "Annuler", attr: { type: "button" } });
    cancel.addEventListener("click", () => this.exit());

    const actions = bar.createDiv({ cls: "ms-actions" });
    const make = (icon, label, fn, extra) => {
      const btn = actions.createEl("button", { cls: "ms-action", attr: { type: "button" } });
      if (extra) btn.addClass(extra);
      obsidian.setIcon(btn.createSpan({ cls: "ms-action-icon", attr: { "aria-hidden": "true" } }), icon);
      btn.createSpan({ cls: "ms-action-label", text: label });
      btn.addEventListener("click", (e) => {
        if (btn.disabled || this.busy) return;
        fn(e);
      });
      return btn;
    };
    this.btns = {
      move: make("folder-input", "Déplacer", () => this.moveFlow()),
      tag: make("tag", "Tag", () => this.tagFlow("add")),
      trash: make("trash-2", "Supprimer", () => this.deleteFlow(), "mod-danger"),
      more: make("more-horizontal", "Plus", () => this.showActionsMenu(this.btns.more))
    };
    this.btns.more.setAttribute("aria-haspopup", "menu");
    this.btns.move.setAttribute("aria-label", "Déplacer vers un dossier");
    this.btns.tag.setAttribute("aria-label", "Ajouter un tag");
    this.btns.trash.setAttribute("aria-label", "Mettre à la corbeille");
    this.btns.more.setAttribute("aria-label", "Plus d'actions");
    this.bar = bar;
  }

  summary() {
    const items = topLevel([...this.selected])
      .map((p) => this.app.vault.getAbstractFileByPath(p))
      .filter(Boolean);
    const folders = items.filter((f) => f instanceof obsidian.TFolder);
    const files = items.filter((f) => f instanceof obsidian.TFile);
    const notes = files.filter((f) => f.extension === "md");
    return { items, folders, files, notes };
  }

  // Toutes les notes de la sélection, y compris celles des dossiers sélectionnés.
  allNotes() {
    const out = new Map();
    const walk = (f) => {
      if (f instanceof obsidian.TFile) {
        if (f.extension === "md") out.set(f.path, f);
      } else if (f instanceof obsidian.TFolder) f.children.forEach(walk);
    };
    this.summary().items.forEach(walk);
    return [...out.values()];
  }

  updateBar() {
    if (!this.bar) return;
    const s = this.summary();
    const n = s.items.length;
    this.countEl.setText(n === 0 ? "Aucune sélection" : `${n} sélectionné${n > 1 ? "s" : ""}`);
    const parts = [];
    if (s.notes.length) parts.push(plural(s.notes.length, "note", "notes"));
    const others = s.files.length - s.notes.length;
    if (others) parts.push(plural(others, "fichier", "fichiers"));
    if (s.folders.length) parts.push(plural(s.folders.length, "dossier", "dossiers"));
    this.detailEl.setText(n === 0 ? "Touchez un élément pour le sélectionner" : parts.join(" · "));
    const off = n === 0 || this.busy;
    this.btns.move.disabled = off;
    this.btns.trash.disabled = off;
    this.btns.tag.disabled = off || this.allNotes().length === 0;
    this.btns.more.disabled = this.busy;
  }

  announce(text) {
    if (!this.liveEl) return;
    this.liveEl.setText("");
    window.setTimeout(() => this.liveEl && this.liveEl.setText(text), 30);
  }

  // --- Éléments entourés dans l'explorateur ----------------------------------

  scheduleDecorate() {
    if (this.frame) return;
    this.frame = window.requestAnimationFrame(() => {
      this.frame = 0;
      this.decorateAll();
    });
  }

  decorateAll() {
    if (!this.active || !this.container) return;
    this.container.querySelectorAll(ROW_SELECTOR).forEach((el) => this.decorate(el));
    this.syncTree();
  }

  includedBy(path) {
    for (const q of this.selected) if (q !== path && isInside(path, q)) return q;
    return null;
  }

  decorate(row) {
    const path = row.getAttribute("data-path");
    if (!path || path === "/") return;
    const on = this.selected.has(path);
    const by = on ? null : this.includedBy(path);
    row.toggleClass("ms-selected", on);
    row.toggleClass("ms-included", !!by);
    const state = on || by ? "true" : "false";
    if (row.getAttribute("aria-selected") !== state) row.setAttribute("aria-selected", state);
  }

  // Arbre de l'explorateur (API interne d'Obsidian), ou null s'il n'a plus la même forme.
  tree() {
    const tree = this.view && this.view.fileItems && this.view.tree;
    const known = tree && tree.selectedDoms && ["selectItem", "deselectItem", "clearSelectedDoms", "setFocusedItem"].every((k) => typeof tree[k] === "function");
    return known ? tree : null;
  }

  // La sélection devient aussi celle d'Obsidian, qui sait la glisser vers un dossier. Il la vide de lui-même
  // quand une page s'ouvre ou qu'un dossier se déplie : elle est donc remise à chaque passage.
  syncTree() {
    const tree = this.tree();
    if (!tree) return;
    const wanted = new Set([...this.selected].map((p) => this.view.fileItems[p]).filter(Boolean));
    for (const item of [...tree.selectedDoms]) if (!wanted.has(item)) tree.deselectItem(item);
    for (const item of wanted) tree.selectItem(item);
  }

  // Ordinateur : le clavier quitte la page ouverte et vient à l'explorateur, sur le dernier élément touché.
  takeKeyboard() {
    if (obsidian.Platform.isMobile || !this.leaf) return;
    const typing = document.activeElement;
    if (typing && typing.blur && typing.matches && typing.matches(EDITABLE_SELECTOR)) typing.blur();
    this.app.workspace.setActiveLeaf(this.leaf, { focus: true });
    const tree = this.tree();
    if (tree) tree.setFocusedItem(this.view.fileItems[this.lastPath] || null, false);
  }

  refresh() {
    this.decorateAll();
    this.updateBar();
  }

  // --- Sélection --------------------------------------------------------------

  normalize() {
    const kept = topLevel([...this.selected]).filter((p) => p !== "/" && this.app.vault.getAbstractFileByPath(p));
    this.selected = new Set(kept);
  }

  toggle(path) {
    const by = this.includedBy(path);
    if (by && !this.selected.has(path)) {
      this.announce(`Déjà inclus avec le dossier « ${nameOf(by)} »`);
      return;
    }
    if (this.selected.has(path)) this.selected.delete(path);
    else this.selected.add(path);
    this.normalize();
    this.lastPath = path;
    this.anchorFolder = parentOf(path);
    this.refresh();
  }

  selectRange(to) {
    const rows = [...this.container.querySelectorAll(ROW_SELECTOR)].map((el) => el.getAttribute("data-path"));
    const a = rows.indexOf(this.lastPath);
    const b = rows.indexOf(to);
    if (a === -1 || b === -1) return this.toggle(to);
    const [from, end] = a < b ? [a, b] : [b, a];
    for (const p of rows.slice(from, end + 1)) if (p !== "/" && !this.includedBy(p)) this.selected.add(p);
    this.normalize();
    this.lastPath = to;
    this.refresh();
  }

  selectAllIn(folderPath) {
    const folder = folderPath === "/" ? this.app.vault.getRoot() : this.app.vault.getAbstractFileByPath(folderPath);
    if (!(folder instanceof obsidian.TFolder)) return;
    for (const c of folder.children) this.selected.add(c.path);
    this.normalize();
    this.refresh();
    this.announce(`${this.summary().items.length} sélectionnés`);
  }

  onRename(file, oldPath) {
    if (!this.active) return;
    this.onDragged(file, oldPath);
    const next = new Set();
    for (const p of this.selected) {
      if (p === oldPath) next.add(file.path);
      else if (isInside(p, oldPath)) next.add(file.path + p.slice(oldPath.length));
      else next.add(p);
    }
    this.selected = next;
    if (!this.busy) this.refresh();
  }

  onDelete(file) {
    if (!this.active) return;
    for (const p of [...this.selected]) if (p === file.path || isInside(p, file.path)) this.selected.delete(p);
    if (!this.busy) this.refresh();
  }

  // --- Événements dans l'explorateur ------------------------------------------

  rowFromEvent(e) {
    if (!this.container) return null;
    const row = e.target instanceof Element ? e.target.closest(ROW_SELECTOR) : null;
    if (!row || !this.container.contains(row)) return null;
    const path = row.getAttribute("data-path");
    return path && path !== "/" ? { row, path } : null;
  }

  onClick(e) {
    if (e.button !== 0) return;
    const hit = this.rowFromEvent(e);
    if (!hit) return;
    // Dossier : sa petite flèche l'ouvre ou le ferme comme d'habitude, son nom le sélectionne.
    if (e.target.closest(FOLD_SELECTOR)) return this.scheduleDecorate();
    e.preventDefault();
    e.stopPropagation();
    if (e.shiftKey && this.lastPath) this.selectRange(hit.path);
    else this.toggle(hit.path);
    this.takeKeyboard();
  }

  // Glisser un élément sélectionné emporte toute la sélection : c'est le glisser-déposer d'Obsidian, qui met les
  // liens à jour et n'écrase jamais un élément du même nom. Un élément non sélectionné part seul.
  onDragStart(e) {
    const hit = this.rowFromEvent(e);
    if (!hit) return;
    this.syncTree();
    if (this.dragged) window.clearTimeout(this.dragged.timer);
    this.dragged = this.selected.has(hit.path) ? { left: new Set(this.selected), moved: 0, timer: 0 } : null;
  }

  // Un élément glissé est arrivé dans son dossier. Une fois tous arrivés, le mode se ferme, comme après « Déplacer ».
  onDragged(file, oldPath) {
    const d = this.dragged;
    if (!d || this.busy || !d.left.has(oldPath) || parentOf(file.path) === parentOf(oldPath)) return;
    d.left.delete(oldPath);
    d.moved++;
    window.clearTimeout(d.timer);
    // Ceux qui étaient déjà dans ce dossier n'ont pas bougé : ils ne sont pas attendus longtemps.
    d.timer = window.setTimeout(() => {
      if (this.dragged !== d) return;
      const dest = parentOf(file.path);
      new obsidian.Notice(`${plural(d.moved, "élément déplacé", "éléments déplacés")} vers ${dest === "/" ? "la racine du coffre" : `« ${dest} »`}.`);
      this.exit();
    }, d.left.size ? 1500 : 200);
  }

  onContextMenu(e) {
    const hit = this.rowFromEvent(e);
    if (!hit) return;
    e.preventDefault();
    e.stopPropagation();
    if (!this.selected.has(hit.path) && !this.includedBy(hit.path)) this.toggle(hit.path);
    this.showActionsMenu(e);
  }

  // Supprimer vise toute la sélection quand l'explorateur a le clavier. Dans le texte d'une page, la touche
  // garde son rôle.
  onDeleteKey(e) {
    if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    if (this.app.workspace.activeLeaf !== this.leaf) return;
    if (document.querySelector(".modal-container, .menu, .suggestion-container")) return;
    if (e.target instanceof Element && e.target.closest(EDITABLE_SELECTOR)) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat && !this.busy) this.deleteFlow();
  }

  onContainerKeydown(e) {
    if (e.key === "Backspace" || e.key === "Delete") return this.onDeleteKey(e);
    if (e.key !== " " && e.key !== "Enter") return;
    // Seulement quand l'explorateur a le clavier : Espace et Entrée gardent leur rôle ailleurs.
    if (!this.container || !(e.target instanceof Node)) return;
    if (!this.container.contains(e.target) && !(e.target === document.body && this.app.workspace.activeLeaf === this.leaf)) return;
    if (e.target instanceof Element && e.target.closest(".ms-bar, input, textarea")) return;
    const row = this.container.querySelector(`${ROW_SELECTOR}.has-focus`);
    if (!row) return;
    const path = row.getAttribute("data-path");
    const isFolder = this.app.vault.getAbstractFileByPath(path) instanceof obsidian.TFolder;
    // Entrée sur un dossier garde son rôle (ouvrir ou fermer). Espace sélectionne toujours.
    if (isFolder && e.key === "Enter") return;
    e.preventDefault();
    e.stopPropagation();
    this.toggle(path);
  }

  onDocumentKeydown(e) {
    if (!this.active || this.external || e.key !== "Escape") return;
    if (document.querySelector(".modal-container, .menu, .suggestion-container")) return;
    e.preventDefault();
    e.stopPropagation();
    this.exit();
  }

  // --- Menu des actions -----------------------------------------------------

  showActionsMenu(anchor) {
    if (!this.active) return;
    const s = this.summary();
    const notes = this.allNotes();
    const none = s.items.length === 0;
    const menu = new obsidian.Menu();
    const add = (title, icon, disabled, fn, section) =>
      menu.addItem((item) => {
        item.setTitle(title).setIcon(icon).setDisabled(!!disabled || this.busy).onClick(fn);
        if (section) item.setSection(section);
      });

    add("Déplacer vers…", "folder-input", none, () => this.moveFlow(), "edit");
    add("Ajouter un tag", "tag", !notes.length, () => this.tagFlow("add"), "edit");
    add("Retirer un tag", "eraser", !notes.length, () => this.tagFlow("remove"), "edit");
    add("Définir une propriété", "list-plus", !notes.length, () => this.propertyFlow(), "edit");
    add("Dupliquer", "copy", !s.files.some((f) => !isGoogleFile(f)), () => this.duplicateFlow(), "edit");
    add("Fusionner les notes", "combine", s.notes.length < 2, () => this.mergeFlow(), "edit");
    add("Copier les liens", "link", !s.files.length, () => this.copyLinksFlow(), "share");
    add("Ouvrir dans des onglets", "file-stack", !s.files.length, () => this.openFlow(), "share");
    const folder = this.anchorFolder || "/";
    if (!this.external) add(folder === "/" ? "Tout sélectionner à la racine" : `Tout sélectionner dans « ${nameOf(folder)} »`, "check-check", false, () => this.selectAllIn(folder), "select");
    if (!this.external) add("Tout désélectionner", "square", none, () => {
      this.selected.clear();
      this.refresh();
      this.announce("Aucune sélection");
    }, "select");
    add("Mettre à la corbeille", "trash-2", none, () => this.deleteFlow(), "danger");

    if (anchor instanceof MouseEvent) menu.showAtMouseEvent(anchor);
    else {
      const el = anchor instanceof HTMLElement ? anchor : this.btns && this.btns.more;
      const r = el ? el.getBoundingClientRect() : { left: window.innerWidth / 2, top: window.innerHeight / 2 };
      menu.showAtPosition({ x: r.left, y: r.top });
    }
  }

  async run(label, fn) {
    if (this.busy) return;
    this.busy = true;
    this.updateBar();
    this.announce(label);
    try {
      await fn();
    } catch (err) {
      console.error("[Sélection multiple]", err);
      new obsidian.Notice(`Sélection multiple : erreur, ${err && err.message ? err.message : err}`);
    } finally {
      this.busy = false;
      if (this.active) {
        this.normalize();
        this.refresh();
      }
    }
  }

  // --- Déplacer ---------------------------------------------------------------

  moveFlow() {
    const s = this.summary();
    if (!s.items.length) return;
    const excluded = s.folders.map((f) => f.path);
    const folders = this.app.vault
      .getAllLoadedFiles()
      .filter((f) => f instanceof obsidian.TFolder)
      .filter((f) => !excluded.some((x) => f.path === x || isInside(f.path, x)))
      .sort((a, b) => (a.path === "/" ? -1 : b.path === "/" ? 1 : a.path.localeCompare(b.path, "fr")));
    new FolderSuggestModal(this.app, folders, s.items.length, (choice) =>
      this.run("Déplacement…", async () => {
        let dest = choice.folder ? choice.folder.path : choice.create;
        if (choice.create) await this.app.vault.createFolder(dest);
        let moved = 0;
        const clash = [];
        const fails = [];
        for (const item of s.items) {
          const target = obsidian.normalizePath(joinPath(dest, item.name));
          if (target === item.path) continue;
          if (this.app.vault.getAbstractFileByPath(target)) {
            clash.push(item.name);
            continue;
          }
          try {
            await this.app.fileManager.renameFile(item, target);
            moved++;
          } catch (err) {
            console.error("[Sélection multiple]", err);
            fails.push(item.name);
          }
        }
        const where = dest === "/" ? "la racine du coffre" : `« ${dest} »`;
        let msg = `${plural(moved, "élément déplacé", "éléments déplacés")} vers ${where}.`;
        if (clash.length) msg += ` ${plural(clash.length, "ignoré", "ignorés")} : un élément du même nom y existe déjà (${clash.join(", ")}).`;
        if (fails.length) msg += ` Échec pour ${fails.join(", ")}.`;
        new obsidian.Notice(msg, clash.length || fails.length ? 8000 : 4000);
        this.exit();
      })
    ).open();
  }

  // --- Supprimer ------------------------------------------------------------

  deleteFlow() {
    const s = this.summary();
    if (!s.items.length) return;
    const getConfig = this.app.vault.getConfig ? (k) => this.app.vault.getConfig(k) : () => undefined;
    const permanent = getConfig("trashOption") === "none";
    const google = s.files.filter(isGoogleFile).length;
    const ask = permanent || google > 0 || getConfig("promptDelete") !== false;
    const doIt = () =>
      this.run("Suppression…", async () => {
        let done = 0;
        for (const item of s.items) {
          try {
            // Un fichier Google est supprimé du coffre : Google Drive (ou Drive View) le met alors dans la
            // corbeille de Google Drive. La corbeille d'Obsidian le déplacerait seulement dans un dossier .trash.
            if (isGoogleFile(item)) await this.app.vault.delete(item);
            else await this.app.fileManager.trashFile(item);
            done++;
          } catch (err) {
            console.error("[Sélection multiple]", err);
          }
        }
        const verb = permanent && !google ? "supprimé" : "mis à la corbeille";
        new obsidian.Notice(`${done} élément${done > 1 ? "s" : ""} ${verb}${done > 1 ? "s" : ""}.`);
        this.exit();
      });
    if (!ask) return doIt();
    const n = s.items.length;
    let inside = 0;
    const count = (f) => {
      if (f instanceof obsidian.TFolder) f.children.forEach((c) => {
        inside++;
        count(c);
      });
    };
    s.folders.forEach(count);
    const names = s.items.slice(0, 6).map((f) => (f instanceof obsidian.TFolder ? `${f.name} (dossier)` : f.name));
    if (n > 6) names.push(`et ${plural(n - 6, "autre", "autres")}`);
    const lines = [names];
    if (inside) lines.push(`Les dossiers contiennent ${plural(inside, "élément", "éléments")}, supprimés avec eux.`);
    const others = n - google;
    if (others) lines.push(permanent ? "La suppression est définitive : votre réglage Obsidian n'utilise pas de corbeille." : "Vous pourrez les récupérer dans la corbeille.");
    if (google) lines.push(`${google > 1 ? "Les fichiers Google vont" : "Le fichier Google va"} dans la corbeille de Google Drive, où ${google > 1 ? "ils restent récupérables" : "il reste récupérable"} 30 jours.`);
    new ConfirmModal(
      this.app,
      {
        title: permanent && others ? `Supprimer définitivement ${plural(n, "élément", "éléments")} ?` : `Mettre ${plural(n, "élément", "éléments")} à la corbeille ?`,
        lines,
        confirmText: permanent && others ? "Supprimer" : "Mettre à la corbeille",
        warning: true
      },
      doIt
    ).open();
  }

  // --- Tags et propriétés ----------------------------------------------------

  // Propriétés gardées dans « Métadonnées des fichiers.json » par le module « Index du coffre »
  // (0.17.0 ou plus). null s'il est absent : les propriétés sont alors dans l'en-tête des notes.
  propsStore() {
    const p = this.app.plugins && this.app.plugins.plugins && this.app.plugins.plugins["index-coffre"];
    return (p && p.api) || null;
  }
  editProps(file, change) {
    const store = this.propsStore();
    return store ? store.modifier(file, change) : this.app.fileManager.processFrontMatter(file, change);
  }

  frontmatterOf(file) {
    const store = this.propsStore();
    if (store) return store.lire(file);
    const c = this.app.metadataCache.getFileCache(file);
    return (c && c.frontmatter) || {};
  }

  allTags() {
    const raw = this.app.metadataCache.getTags ? Object.keys(this.app.metadataCache.getTags()) : [];
    return [...new Set(raw.map(cleanTag))].sort((a, b) => a.localeCompare(b, "fr"));
  }

  tagFlow(mode) {
    const notes = this.allNotes();
    if (!notes.length) return new obsidian.Notice("Aucune note dans la sélection.");
    const tags =
      mode === "add"
        ? this.allTags()
        : [...new Set(notes.flatMap((n) => fmTags(this.frontmatterOf(n))))].sort((a, b) => a.localeCompare(b, "fr"));
    if (mode === "remove" && !tags.length) return new obsidian.Notice("Les notes sélectionnées n'ont aucun tag dans leurs propriétés.");
    new TagModal(this.app, { mode, count: notes.length, tags }, (tag) =>
      this.run(mode === "add" ? "Ajout du tag…" : "Retrait du tag…", async () => {
        const fn = mode === "add" ? addTag : removeTag;
        let changed = 0;
        for (const note of notes) {
          // Évite de réécrire les notes qui n'ont pas besoin de changer.
          if (!fn(JSON.parse(JSON.stringify(this.frontmatterOf(note))), tag)) continue;
          await this.editProps(note, (fm) => fn(fm, tag));
          changed++;
        }
        const untouched = notes.length - changed;
        let msg =
          mode === "add"
            ? `#${tag} ajouté à ${plural(changed, "note", "notes")}.`
            : `#${tag} retiré de ${plural(changed, "note", "notes")}.`;
        if (untouched) msg += mode === "add" ? ` ${untouched} l'avai${untouched > 1 ? "en" : ""}t déjà.` : ` ${untouched} ne l'avai${untouched > 1 ? "en" : ""}t pas.`;
        if (mode === "remove") {
          const inline = notes.some((n) => {
            const c = this.app.metadataCache.getFileCache(n);
            return c && (c.tags || []).some((t) => cleanTag(t.tag).toLowerCase() === tag.toLowerCase());
          });
          if (inline) msg += " Les #tags écrits dans le texte restent en place.";
        }
        new obsidian.Notice(msg);
      })
    ).open();
  }

  propertyType(name) {
    if (!name) return undefined;
    const mtm = this.app.metadataTypeManager;
    try {
      if (mtm) {
        if (mtm.getAssignedWidget) {
          const w = mtm.getAssignedWidget(name);
          if (w) return w;
        }
        if (mtm.getPropertyInfo) {
          const info = mtm.getPropertyInfo(name);
          if (info && (info.widget || info.type)) return info.widget || info.type;
        }
        const p = mtm.properties && mtm.properties[name.toLowerCase()];
        if (p && (p.widget || p.type)) return p.widget || p.type;
      }
      const all = this.app.metadataCache.getAllPropertyInfos && this.app.metadataCache.getAllPropertyInfos();
      const info = all && (all[name] || all[name.toLowerCase()]);
      if (info && (info.widget || info.type)) return info.widget || info.type;
    } catch (err) {
      // API interne absente : pas de type connu.
    }
    if (name.toLowerCase() === "tags") return "tags";
    if (name.toLowerCase() === "aliases") return "aliases";
    return undefined;
  }

  propertyNames() {
    const all = this.app.metadataCache.getAllPropertyInfos && this.app.metadataCache.getAllPropertyInfos();
    let names = all ? Object.values(all).map((i) => i.name || "") : [];
    if (!names.length) {
      const set = new Set();
      for (const f of this.app.vault.getMarkdownFiles()) Object.keys(this.frontmatterOf(f)).forEach((k) => set.add(k));
      names = [...set];
    }
    return names.filter(Boolean).sort((a, b) => a.localeCompare(b, "fr"));
  }

  propertyFlow() {
    const notes = this.allNotes();
    if (!notes.length) return new obsidian.Notice("Aucune note dans la sélection.");
    new PropertyModal(this.app, { count: notes.length, names: this.propertyNames(), typeOf: (n) => this.propertyType(n) }, ({ name, parsed, remove }) =>
      this.run("Mise à jour des propriétés…", async () => {
        const fn = remove ? (fm) => removeProperty(fm, name) : (fm) => applyProperty(fm, name, parsed);
        let changed = 0;
        for (const note of notes) {
          if (!fn(JSON.parse(JSON.stringify(this.frontmatterOf(note))))) continue;
          await this.editProps(note, fn);
          changed++;
        }
        new obsidian.Notice(
          remove ? `Propriété « ${name} » retirée de ${plural(changed, "note", "notes")}.` : `Propriété « ${name} » mise à jour dans ${plural(changed, "note", "notes")}.`
        );
      })
    ).open();
  }

  // --- Dupliquer, copier les liens, ouvrir -----------------------------------

  duplicateFlow() {
    const s = this.summary();
    this.run("Duplication…", async () => {
      let done = 0;
      const google = s.files.filter(isGoogleFile);
      for (const f of s.files.filter((x) => !isGoogleFile(x))) {
        const target = copyPath(f.path, (p) => !!this.app.vault.getAbstractFileByPath(p));
        await this.app.vault.copy(f, target);
        const store = this.propsStore();
        if (store && f.extension === "md" && store.dansJson(f.path)) await store.copier(f.path, target);
        done++;
      }
      let msg = `${plural(done, "fichier dupliqué", "fichiers dupliqués")}.`;
      if (s.folders.length) msg += " Les dossiers ne sont pas dupliqués.";
      if (google.length) msg += " Les fichiers Google se dupliquent dans Google Drive.";
      new obsidian.Notice(msg);
    });
  }

  async copyLinksFlow() {
    const s = this.summary();
    const source = (this.app.workspace.getActiveFile() || { path: "" }).path;
    const text = s.files.map((f) => `- ${this.app.fileManager.generateMarkdownLink(f, source)}`).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      let msg = `${plural(s.files.length, "lien copié", "liens copiés")}.`;
      if (s.folders.length) msg += " Les dossiers n'ont pas de lien.";
      new obsidian.Notice(msg);
    } catch (err) {
      new obsidian.Notice("Impossible d'accéder au presse-papiers.");
    }
  }

  async openFlow() {
    const s = this.summary();
    const files = s.files.slice(0, MAX_OPEN);
    for (const f of files) await this.app.workspace.getLeaf("tab").openFile(f, { active: false });
    if (s.files.length > MAX_OPEN) new obsidian.Notice(`Les ${MAX_OPEN} premiers fichiers sont ouverts.`);
    else new obsidian.Notice(`${plural(files.length, "onglet ouvert", "onglets ouverts")}.`);
  }

  // --- Fusionner ------------------------------------------------------------

  mergeFlow() {
    // Ordre de sélection : la première note touchée est proposée comme note principale.
    const notes = [...this.selected]
      .map((p) => this.app.vault.getAbstractFileByPath(p))
      .filter((f) => f instanceof obsidian.TFile && f.extension === "md");
    if (notes.length < 2) return new obsidian.Notice("Sélectionnez au moins deux notes.");
    new MergeModal(this.app, notes, (target, others) => this.run("Fusion…", () => this.merge(target, others))).open();
  }

  async merge(target, others) {
    const vault = this.app.vault;
    const mc = this.app.metadataCache;
    const fmgr = this.app.fileManager;
    const otherPaths = new Set(others.map((o) => o.path));

    // 1. Rediriger les liens vers les notes fusionnées, avant de lire leur contenu.
    const sources = new Set([target.path, ...otherPaths]);
    for (const [src, dests] of Object.entries(mc.resolvedLinks || {})) {
      if (Object.keys(dests).some((d) => otherPaths.has(d))) sources.add(src);
    }
    let links = 0;
    for (const src of sources) {
      const file = vault.getAbstractFileByPath(src);
      if (!(file instanceof obsidian.TFile) || file.extension !== "md") continue;
      const cache = mc.getFileCache(file);
      if (!cache) continue;
      const edits = [];
      const fmReplacements = [];
      const plan = (ref) => {
        const { path, subpath } = obsidian.parseLinktext(ref.link);
        const dest = mc.getFirstLinkpathDest(path, src);
        if (!dest || !otherPaths.has(dest.path)) return null;
        const sub = subpath || `#${safeHeading(dest.basename)}`;
        const alias = hasExplicitAlias(ref.original) ? ref.displayText : subpath ? undefined : dest.basename;
        return { sub, alias };
      };
      for (const ref of [...(cache.links || []), ...(cache.embeds || [])]) {
        const p = plan(ref);
        if (!p) continue;
        const embed = ref.original.startsWith("!");
        let md = fmgr.generateMarkdownLink(target, src, p.sub, embed ? undefined : p.alias);
        if (embed && !md.startsWith("!")) md = `!${md}`;
        edits.push({ start: ref.position.start.offset, end: ref.position.end.offset, text: md, original: ref.original });
      }
      for (const ref of cache.frontmatterLinks || []) {
        const p = plan(ref);
        if (!p) continue;
        const text = `[[${mc.fileToLinktext(target, src)}${p.sub}${p.alias ? `|${p.alias}` : ""}]]`;
        fmReplacements.push([ref.original, text]);
      }
      if (edits.length) {
        await vault.process(file, (text) => {
          const r = applyEdits(text, edits);
          links += r.applied;
          return r.text;
        });
      }
      if (fmReplacements.length) {
        await fmgr.processFrontMatter(file, (fm) => {
          for (const [from, to] of fmReplacements) {
            for (const k of Object.keys(fm)) fm[k] = replaceInValues(fm[k], from, to);
          }
        });
        links += fmReplacements.length;
      }
    }

    // 2. Ajouter le texte des autres notes et réunir leurs propriétés.
    let appended = "";
    const fms = [];
    const store = this.propsStore();
    if (store) await store.rediriger(others.map((o) => ({ from: o.path, to: target.path })));
    for (const o of others) {
      const { yaml, body } = splitFrontmatter(await vault.read(o));
      if (yaml) {
        try {
          const parsed = obsidian.parseYaml(yaml);
          if (parsed && typeof parsed === "object") fms.push(parsed);
        } catch (err) {
          console.warn("[Sélection multiple] propriétés illisibles dans", o.path, err);
        }
      }
      const kept = store ? store.dansLeJson(o.path) : {};
      if (Object.keys(kept).length) fms.push(kept);
      appended += `\n\n## ${safeHeading(o.basename)}\n\n${body.trim()}`;
    }
    await vault.process(target, (text) => text.replace(/\s+$/, "") + appended + "\n");
    const conflicts = new Set();
    if (fms.length) {
      await this.editProps(target, (fm) => {
        for (const ofm of fms) mergeFrontmatter(fm, ofm).forEach((k) => conflicts.add(k));
      });
    }

    // 3. Corbeille pour les notes fusionnées.
    for (const o of others) await fmgr.trashFile(o);

    let msg = `${plural(others.length + 1, "note fusionnée", "notes fusionnées")} dans « ${target.basename} ».`;
    if (links) msg += ` ${plural(links, "lien redirigé", "liens redirigés")}.`;
    if (conflicts.size) msg += ` Valeurs différentes gardées de la note principale : ${[...conflicts].join(", ")}.`;
    new obsidian.Notice(msg, conflicts.size ? 10000 : 5000);
    this.exit();
    await this.app.workspace.getLeaf(false).openFile(target);
  }
}

module.exports = MultiSelectPlugin;
module.exports.default = MultiSelectPlugin;
module.exports.__internals = {
  parentOf,
  nameOf,
  joinPath,
  isInside,
  topLevel,
  copyPath,
  normalizeTag,
  fmTags,
  addTag,
  removeTag,
  parseValue,
  applyProperty,
  removeProperty,
  mergeFrontmatter,
  splitFrontmatter,
  safeHeading,
  applyEdits,
  hasExplicitAlias,
  isGoogleFile,
  replaceInValues
};
