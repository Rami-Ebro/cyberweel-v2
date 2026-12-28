/** Legacy labels need translation before paint, including lazy-mounted UI. Walk
 * each eligible subtree once; don't query ancestors for every descendant or
 * enter opt-out/script/code subtrees just to reject all their nodes. */
export const DASHBOARD_TRANSLATION_SKIP = "script, style, code, pre, [data-no-dashboard-translate]";

export function visitDashboardTranslationTree(
  root: Node,
  element: (node: Element) => void,
  text: (node: Node) => void,
) {
  if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.TEXT_NODE) return;
  if (root.parentElement?.closest(DASHBOARD_TRANSLATION_SKIP)) return;

  // Stack holds only siblings to resume when descending; no descendants are
  // retained after this synchronous walk. Propagate textarea exclusion so
  // text is never changed, while textarea attributes can still be translated.
  const pending: Array<{ node: Node; inTextarea: boolean }> = [];
  let current: Node | null = root;
  let inTextarea = Boolean(root.parentElement?.closest("textarea"));
  while (current) {
    let descend = false;
    let childInTextarea: boolean = inTextarea;
    if (current.nodeType === Node.ELEMENT_NODE) {
      const target = current as Element;
      if (!target.matches(DASHBOARD_TRANSLATION_SKIP)) {
        element(target);
        descend = current.firstChild !== null;
        childInTextarea = inTextarea || target.localName === "textarea";
      }
    } else if (current.nodeType === Node.TEXT_NODE && !inTextarea) {
      text(current);
    }
    if (descend) {
      if (current !== root && current.nextSibling) pending.push({ node: current.nextSibling, inTextarea });
      current = current.firstChild;
      inTextarea = childInTextarea;
    } else if (current !== root && current.nextSibling) {
      current = current.nextSibling;
    } else {
      const next = pending.pop();
      current = next?.node ?? null;
      if (next) inTextarea = next.inTextarea;
    }
  }
}
