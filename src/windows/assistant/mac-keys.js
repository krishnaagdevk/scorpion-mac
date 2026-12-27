// A Mac keyboard calls the Alt key Option. Shortcut labels are written with "Alt" all over the app,
// so on a Mac they are renamed where they appear instead of in each place that writes one.
(function () {
  const optionKeyText = (text) => text.replace(/^Alt$|\bAlt(?=\s*\+)/g, "Option");

  if (typeof module !== "undefined" && module.exports) module.exports = { optionKeyText };
  if (typeof document === "undefined" || !/Mac/i.test(navigator.platform)) return;

  // What the user, the interviewer or the AI wrote stays as written.
  const CONTENT = "#qa-feed, #chat-messages, #review-output-body, #panel-transcript, pre, code, textarea";
  const ATTRIBUTES = ["data-tooltip", "title", "aria-label"];

  const rename = (node) => {
    const element = node.nodeType === 1 ? node : node.parentElement;
    if (!element || element.closest(CONTENT)) return;
    if (node.nodeType === 3) {
      const next = optionKeyText(node.nodeValue);
      if (next !== node.nodeValue) node.nodeValue = next;
      return;
    }
    for (const name of ATTRIBUTES) {
      const value = node.getAttribute(name);
      if (value && optionKeyText(value) !== value) node.setAttribute(name, optionKeyText(value));
    }
    node.childNodes.forEach((child) => (child.nodeType === 1 || child.nodeType === 3) && rename(child));
  };

  addEventListener("DOMContentLoaded", () => {
    rename(document.body);
    new MutationObserver((changes) => {
      for (const change of changes) {
        if (change.type === "childList") change.addedNodes.forEach(rename);
        else rename(change.target);
      }
    }).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributeFilter: ATTRIBUTES,
    });
  });
})();
