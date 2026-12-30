"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const ob = require("./obsidian-stub");
const Plugin = require("../plugin/main.js");
const I = Plugin.__internals;

test("topLevel retire ce qui est déjà couvert par un dossier sélectionné", () => {
  assert.deepEqual(I.topLevel(["A/b.md", "A", "C.md", "A b/c.md", "A/B/c.md"]), ["A", "C.md", "A b/c.md"]);
  assert.deepEqual(I.topLevel(["x.md", "x.md"]), ["x.md"]);
});

test("isInside distingue « A » de « A b »", () => {
  assert.equal(I.isInside("A/x.md", "A"), true);
  assert.equal(I.isInside("A b/x.md", "A"), false);
  assert.equal(I.isInside("A", "A"), false);
  assert.equal(I.isInside("x.md", "/"), true);
});

test("copyPath suit la numérotation d'Obsidian", () => {
  const taken = new Set(["D/Note 1.md"]);
  assert.equal(I.copyPath("D/Note.md", (p) => taken.has(p)), "D/Note 2.md");
  assert.equal(I.copyPath("image.png", () => false), "image 1.png");
  assert.equal(I.copyPath(".config", () => false), ".config 1");
});

test("normalizeTag nettoie et refuse les tags invalides", () => {
  assert.deepEqual(I.normalizeTag("  #projet client "), { tag: "projet-client" });
  assert.deepEqual(I.normalizeTag("projet/client"), { tag: "projet/client" });
  assert.deepEqual(I.normalizeTag("été"), { tag: "été" });
  assert.ok(I.normalizeTag("").error);
  assert.ok(I.normalizeTag("2026").error);
  assert.ok(I.normalizeTag("a,b").error);
  assert.ok(I.normalizeTag("/a").error);
});

test("addTag et removeTag respectent la clé et le format existants", () => {
  const fm = { Tags: "a, b" };
  assert.equal(I.addTag(fm, "c"), true);
  assert.deepEqual(fm, { Tags: ["a", "b", "c"] });
  assert.equal(I.addTag(fm, "C"), false);
  const empty = {};
  assert.equal(I.addTag(empty, "x"), true);
  assert.deepEqual(empty, { tags: ["x"] });
  assert.equal(I.removeTag(fm, "#b"), false, "le # doit être retiré avant l'appel");
  assert.equal(I.removeTag(fm, "b"), true);
  assert.deepEqual(fm, { Tags: ["a", "c"] });
  const last = { tags: ["x"] };
  I.removeTag(last, "x");
  assert.deepEqual(last, {});
  assert.deepEqual(I.fmTags({ tags: ["#a", null, "b"] }), ["a", "b"]);
});

test("parseValue suit le type de la propriété", () => {
  assert.deepEqual(I.parseValue("3,5", "number"), { value: 3.5 });
  assert.ok(I.parseValue("abc", "number").error);
  assert.deepEqual(I.parseValue("oui", "checkbox"), { value: true });
  assert.deepEqual(I.parseValue("a, b,", "multitext"), { list: ["a", "b"] });
  assert.deepEqual(I.parseValue("12", undefined), { value: 12 });
  assert.deepEqual(I.parseValue("[[Acme]]", "text"), { value: "[[Acme]]" });
  assert.deepEqual(I.parseValue("", "text"), { value: null });
});

test("applyProperty ajoute aux listes et remplace le reste", () => {
  const fm = { Statut: "a", liste: "x" };
  assert.equal(I.applyProperty(fm, "statut", { value: "b" }), true);
  assert.equal(fm.Statut, "b");
  assert.equal(I.applyProperty(fm, "statut", { value: "b" }), false);
  I.applyProperty(fm, "liste", { list: ["y", "x"] });
  assert.deepEqual(fm.liste, ["x", "y"]);
  assert.equal(I.applyProperty(fm, "liste", { list: ["y"] }), false);
  assert.equal(I.removeProperty(fm, "STATUT"), true);
  assert.equal("Statut" in fm, false);
});

test("mergeFrontmatter réunit les listes et signale les conflits", () => {
  const t = { tags: ["a"], statut: "en cours", vide: null };
  const c = I.mergeFrontmatter(t, { tags: ["b", "a"], statut: "fini", vide: "ok", nouveau: 1 });
  assert.deepEqual(t, { tags: ["a", "b"], statut: "en cours", vide: "ok", nouveau: 1 });
  assert.deepEqual(c, ["statut"]);
});

test("splitFrontmatter gère les propriétés vides et absentes", () => {
  assert.deepEqual(I.splitFrontmatter("---\na: 1\n---\nTexte"), { yaml: "a: 1", body: "Texte" });
  assert.deepEqual(I.splitFrontmatter("---\n---\nTexte"), { yaml: "", body: "Texte" });
  assert.deepEqual(I.splitFrontmatter("Texte\n---\n"), { yaml: null, body: "Texte\n---\n" });
});

test("applyEdits ignore un remplacement dont le texte a changé", () => {
  const r = I.applyEdits("aa [[X]] bb [[Y]]", [
    { start: 3, end: 8, text: "[[Z]]", original: "[[X]]" },
    { start: 12, end: 17, text: "[[W]]", original: "[[Q]]" }
  ]);
  assert.deepEqual(r, { text: "aa [[Z]] bb [[Y]]", applied: 1 });
});

test("hasExplicitAlias", () => {
  assert.equal(I.hasExplicitAlias("[[A|b]]"), true);
  assert.equal(I.hasExplicitAlias("[[A#h]]"), false);
  assert.equal(I.hasExplicitAlias("[texte](A.md)"), true);
  assert.equal(I.hasExplicitAlias("![[A]]"), false);
});

// --- Fusion de bout en bout sur un faux coffre ------------------------------

function fakeApp(files) {
  const contents = new Map(Object.entries(files));
  const objects = new Map([...contents.keys()].map((p) => [p, new ob.TFile(p)]));
  const trashed = [];
  const linkRe = /(!?)\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;
  const resolve = (link) => [...objects.values()].find((f) => f.basename === link || f.path === link || f.path === `${link}.md`) || null;
  const parseFm = (text) => {
    const { yaml } = I.splitFrontmatter(text);
    return yaml ? ob.parseYaml(yaml) : undefined;
  };
  const cacheOf = (path) => {
    const text = contents.get(path);
    const links = [];
    const embeds = [];
    const { yaml } = I.splitFrontmatter(text);
    const fmEnd = yaml === null ? 0 : text.indexOf("\n---", 4) + 4;
    for (const m of text.matchAll(linkRe)) {
      if (m.index < fmEnd) continue;
      const ref = { link: m[2], original: m[0], displayText: m[3] || m[2], position: { start: { offset: m.index }, end: { offset: m.index + m[0].length } } };
      (m[1] ? embeds : links).push(ref);
    }
    const frontmatterLinks = [];
    if (yaml) for (const m of yaml.matchAll(linkRe)) frontmatterLinks.push({ link: m[2], original: m[0], displayText: m[3] || m[2], key: "x" });
    return { links, embeds, frontmatterLinks, frontmatter: parseFm(text) };
  };
  const resolvedLinks = () => {
    const out = {};
    for (const p of contents.keys()) {
      const c = cacheOf(p);
      out[p] = {};
      for (const r of [...c.links, ...c.embeds, ...c.frontmatterLinks]) {
        const d = resolve(ob.parseLinktext(r.link).path);
        if (d) out[p][d.path] = 1;
      }
    }
    return out;
  };
  const dumpFm = (fm) => Object.entries(fm).map(([k, v]) => `${k}: ${Array.isArray(v) ? `[${v.join(", ")}]` : v}`).join("\n");
  const app = {
    vault: {
      getAbstractFileByPath: (p) => objects.get(p) || null,
      read: async (f) => contents.get(f.path),
      process: async (f, fn) => contents.set(f.path, fn(contents.get(f.path)))
    },
    metadataCache: {
      get resolvedLinks() {
        return resolvedLinks();
      },
      getFileCache: (f) => cacheOf(f.path),
      getFirstLinkpathDest: (lp) => resolve(lp),
      fileToLinktext: (f) => f.basename
    },
    fileManager: {
      generateMarkdownLink: (f, src, sub = "", alias) => `[[${f.basename}${sub}${alias ? `|${alias}` : ""}]]`,
      processFrontMatter: async (f, fn) => {
        const { body } = I.splitFrontmatter(contents.get(f.path));
        const fm = parseFm(contents.get(f.path)) || {};
        fn(fm);
        contents.set(f.path, `---\n${dumpFm(fm)}\n---\n${body}`);
      },
      trashFile: async (f) => {
        trashed.push(f.path);
        contents.delete(f.path);
        objects.delete(f.path);
      }
    },
    workspace: { getLeaf: () => ({ openFile: async () => {} }) }
  };
  return { app, contents, objects, trashed };
}

test("fusion : contenu ajouté, propriétés réunies, liens redirigés, notes à la corbeille", async () => {
  const { app, contents, objects, trashed } = fakeApp({
    "Main.md": "---\ntags: [a]\n---\nTexte principal. Voir [[Old]].\n",
    "Old.md": "---\ntags: [b]\nstatut: fini\n---\nAncien texte avec [[Main]].",
    "Autre.md": "---\nlien: [[Old]]\n---\nLiens : [[Old]], [[Old#Partie|ici]], ![[Old]], [[Main]].",
    "Vide.md": "Rien."
  });
  const plugin = new Plugin(app);
  plugin.exit = () => {};
  await plugin.merge(objects.get("Main.md"), [objects.get("Old.md")]);

  assert.deepEqual(trashed, ["Old.md"]);
  const main = contents.get("Main.md");
  assert.match(main, /^---\ntags: \[a, b\]\nstatut: fini\n---\n/);
  assert.match(main, /Voir \[\[Main#Old\|Old\]\]\./);
  assert.match(main, /\n\n## Old\n\nAncien texte avec \[\[Main\]\]\.\n$/);
  assert.equal(
    I.splitFrontmatter(contents.get("Autre.md")).body,
    "Liens : [[Main#Old|Old]], [[Main#Partie|ici]], ![[Main#Old]], [[Main]]."
  );
  assert.match(contents.get("Autre.md"), /lien: \[\[Main#Old\|Old\]\]/);
  assert.equal(contents.get("Vide.md"), "Rien.");
  assert.match(ob.notices.at(-1), /2 notes fusionnées dans « Main »\. 5 liens redirigés\./);
});

test("isGoogleFile reconnaît les fichiers Google", () => {
  assert.equal(I.isGoogleFile(new ob.TFile("D/Budget.gsheet")), true);
  assert.equal(I.isGoogleFile(new ob.TFile("Doc.GDOC")), true);
  assert.equal(I.isGoogleFile(new ob.TFile("Note.md")), false);
  assert.equal(I.isGoogleFile(new ob.TFolder("D")), false);
});

test("actOn : actions sur des chemins choisis ailleurs, onDone appelé à la sortie", () => {
  const { app, objects } = fakeApp({ "A.md": "a", "B.md": "b" });
  const plugin = new Plugin(app);
  plugin.selected = new Set();
  let called = 0;
  let flow = null;
  plugin.moveFlow = () => (flow = [...plugin.selected]);
  assert.equal(plugin.actOn(["A.md", "B.md", "absent.md"], "move", null, () => called++), true);
  assert.deepEqual(flow, ["A.md", "B.md"]);
  assert.equal(plugin.active, true);
  assert.ok(plugin.external);
  plugin.exit();
  assert.equal(called, 1);
  assert.equal(plugin.active, false);
  assert.equal(plugin.external, null);
  assert.equal(plugin.actOn(["absent.md"], "move", null, () => called++), false);
  assert.equal(plugin.active, false);
  assert.ok(objects.get("A.md"));
});

// Arbre d'Obsidian réduit à ce que le module utilise.
function fakeTree() {
  const tree = { selectedDoms: new Set(), focusedItem: null };
  tree.selectItem = (i) => tree.selectedDoms.add(i);
  tree.deselectItem = (i) => tree.selectedDoms.delete(i);
  tree.clearSelectedDoms = () => tree.selectedDoms.clear();
  tree.setFocusedItem = (i) => (tree.focusedItem = i);
  return tree;
}

test("la sélection devient celle d'Obsidian, même s'il l'a vidée entre-temps", () => {
  const p = new Plugin({});
  const items = { "a.md": { n: "a" }, "b.md": { n: "b" }, "c.md": { n: "c" } };
  p.view = { tree: fakeTree(), fileItems: items };
  p.selected = new Set(["a.md", "b.md"]);
  p.view.tree.selectItem(items["c.md"]);
  p.syncTree();
  assert.deepEqual([...p.view.tree.selectedDoms], [items["a.md"], items["b.md"]]);
  p.view.tree.clearSelectedDoms();
  p.syncTree();
  assert.equal(p.view.tree.selectedDoms.size, 2);
  // Forme interne inconnue : rien ne casse.
  p.view = { tree: {}, fileItems: items };
  p.syncTree();
  assert.equal(p.tree(), null);
});

test("glisser-déposer : le mode se ferme une fois tous les éléments arrivés", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  global.window = global;
  const p = new Plugin({});
  p.active = true;
  p.refresh = () => {};
  let closed = 0;
  p.exit = () => closed++;
  p.selected = new Set(["A/x.md", "A/y.md"]);
  p.dragged = { left: new Set(p.selected), moved: 0, timer: 0 };
  // Renommé sur place : ce n'est pas un déplacement.
  p.onRename(new ob.TFile("A/autre 2.md"), "A/autre.md");
  assert.equal(p.dragged.moved, 0);
  p.onRename(new ob.TFile("B/x.md"), "A/x.md");
  t.mock.timers.tick(1000);
  assert.equal(closed, 0);
  p.onRename(new ob.TFile("B/y.md"), "A/y.md");
  t.mock.timers.tick(200);
  assert.equal(closed, 1);
  assert.deepEqual([...p.selected], ["B/x.md", "B/y.md"]);
  assert.equal(ob.notices.at(-1), "2 éléments déplacés vers « B ».");
});
