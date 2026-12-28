import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { translateDashboardText } from "../src/lib/dashboard-i18n.ts";
import { DASHBOARD_TRANSLATION_SKIP, visitDashboardTranslationTree } from "../src/lib/dashboard-translation-dom.ts";

const NodeType = { ELEMENT_NODE: 1, TEXT_NODE: 3 };
globalThis.Node = NodeType;

class Text {
  nodeType = 3;
  parentElement = null;
  constructor(nodeValue) { this.nodeValue = nodeValue; }
  get nextSibling() { return this.parentElement?.children[this.parentElement.children.indexOf(this)+1] ?? null; }
}
class Element {
  nodeType = 1;
  parentElement = null;
  constructor(localName, attrs = {}, children = []) {
    this.localName = localName;
    this.attrs = {...attrs};
    this.children = children.map(c => typeof c === "string" ? new Text(c) : c);
    for (const child of this.children) child.parentElement = this;
  }
  get firstChild() { return this.children[0] ?? null; }
  get nextSibling() { return this.parentElement?.children[this.parentElement.children.indexOf(this)+1] ?? null; }
  matches(selector) { return selector === "textarea" ? this.localName === "textarea" : ["script","style","code","pre"].includes(this.localName) || this.hasAttribute("data-no-dashboard-translate"); }
  closest(selector) { this.closestCalls = (this.closestCalls ?? 0)+1; if (this.matches(selector)) return this; for (let p=this.parentElement; p; p=p.parentElement) if (p.matches(selector)) return p; return null; }
  hasAttribute(key) { return key in this.attrs; }
  getAttribute(key) { return this.attrs[key] ?? null; }
  setAttribute(key,value) { this.attrs[key]=value; }
}
const make = (name,attrs,...children) => new Element(name,attrs,children);
const label = "أدوات السفير";
const translated = translateDashboardText(label,"en");
assert.notEqual(translated,label);
const provider=readFileSync("src/components/dashboard-i18n-provider.tsx","utf8");
const definitions = provider.slice(provider.indexOf("const translatedText"),provider.indexOf("export function useDashboardI18n"));
const executable = ts.transpileModule(definitions,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText;
const getTranslator = () => new Function("Node","translateDashboardText","DASHBOARD_TRANSLATION_SKIP","visitDashboardTranslationTree",executable+"\nreturn {translateTree,translateTextNode,translateElement};")(NodeType,translateDashboardText,DASHBOARD_TRANSLATION_SKIP,visitDashboardTranslationTree);

test("walk preserves preorder, rejects opt-out and code subtrees, treats textarea text as data",()=>{
  const title=make("label",{},label);
  const ignored=make("div",{"data-no-dashboard-translate":""},make("span",{},label));
  const editor=make("textarea",{placeholder:label},label,make("span",{title:label},label));
  const tail=make("button",{"aria-label":label},label);
  const root=make("div",{},title,ignored,make("pre",{},label),editor,tail);
  const visited=[];
  visitDashboardTranslationTree(root,e=>visited.push(e.localName),n=>visited.push(n.nodeValue));
  assert.deepEqual(visited,["div","label",label,"textarea","span","button",label]);
  const {translateTree}=getTranslator();
  translateTree(root,"en");
  assert.equal(title.children[0].nodeValue,translated);
  assert.equal(ignored.children[0].children[0].nodeValue,label);
  assert.equal(editor.attrs.placeholder,translated);
  assert.equal(editor.children[0].nodeValue,label);
  assert.equal(editor.children[1].attrs.title,translated);
  assert.equal(editor.children[1].children[0].nodeValue,label);
  assert.equal(tail.attrs["aria-label"],translated);
  assert.equal(tail.children[0].nodeValue,translated);
  translateTree(root,"ar");
  assert.equal(title.children[0].nodeValue,label);
  assert.equal(editor.attrs.placeholder,label);
  assert.equal(tail.attrs["aria-label"],label);
});

test("mutation roots obey ancestor opt-out and textarea exclusions; lazy panel translations remain reversible",()=>{
  const node=make("span",{title:label},label);
  const panel=make("section",{"data-no-dashboard-translate":""},node);
  const {translateTree}=getTranslator();
  translateTree(node,"en");
  assert.equal(node.attrs.title,label);
  delete panel.attrs["data-no-dashboard-translate"];
  translateTree(panel,"en");
  assert.equal(node.attrs.title,translated);
  assert.equal(node.children[0].nodeValue,translated);
  translateTree(node.children[0],"ar");
  assert.equal(node.children[0].nodeValue,label);
  const editor=make("textarea",{},make("span",{title:label},label));
  translateTree(editor.children[0],"en");
  assert.equal(editor.children[0].attrs.title,translated);
  assert.equal(editor.children[0].children[0].nodeValue,label);
});

test("per-attribute edits and dynamic translated text preserve the latest original",()=>{
  const {translateTree,translateTextNode,translateElement}=getTranslator();
  const title=make("input",{placeholder:label,"aria-label":label,title:label});
  translateTree(title,"en");
  const changed="حفظ";
  title.attrs.placeholder=changed;
  translateElement(title,"en",false,new Set(["placeholder"]));
  assert.equal(title.attrs.placeholder,translateDashboardText(changed,"en"));
  assert.equal(title.attrs["aria-label"],translated);
  translateTree(title,"ar");
  assert.equal(title.attrs.placeholder,changed);
  assert.equal(title.attrs["aria-label"],label);
  const node=make("div",{},label);
  translateTree(node,"en");
  node.children[0].nodeValue=changed;
  translateTextNode(node.children[0],"en");
  assert.equal(node.children[0].nodeValue,translateDashboardText(changed,"en"));
  translateTree(node,"ar");
  assert.equal(node.children[0].nodeValue,changed);
});

test("deep text traversal checks ancestors only at subtree root and never visits skipped children",()=>{
  let children=[];
  for(let i=0;i<1000;i++)children.push(make("div",{},make("span",{},label),make("code",{},make("span",{},label))));
  const root=make("section",{},...children);
  let textCount=0,elementCount=0;
  visitDashboardTranslationTree(root,()=>elementCount++,()=>textCount++);
  assert.equal(textCount,1000);assert.equal(elementCount,2001);
  assert.equal(children.reduce((n,c)=>n+(c.closestCalls??0)+(c.children[0].closestCalls??0),0),0);
});

test("initial language scan synchronous; mutation transactions coalesce prior to paint, not full rescan on pathname",()=>{
  assert.match(provider,/translateTree\(document.body, lang\);[\s\S]*root.dataset.dashboardLang = lang;\s*finishLegacyEnglishBootstrap\(lang\)/);
  assert.match(provider,/const covered = new WeakMap<Node, boolean>/);
  assert.match(provider,/changedAttributes = new Map<Element, Set<string>>/);
  assert.match(provider,/observer.takeRecords\(\)/);
  assert.match(provider,/\}, \[active, dir, lang\]\);/);
  assert.match(provider,/attributeFilter: \[\.\.\.attributes, "data-no-dashboard-translate"\]/);
  assert.doesNotMatch(provider,/requestAnimationFrame/);
});
