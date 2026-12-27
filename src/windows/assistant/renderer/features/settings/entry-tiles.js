// A list in the profile (projects, saved answers) as tiles: click one to edit it at full size.
// The section's text field stays the only copy of the data, so "Edit as text" and saving just use it.
export function createEntryTiles({ pane, field, parse, format, untitled, missing, onChange, onCancel, onError }) {
  const find = (selector) => pane.querySelector(selector);
  const list = find(".entry-tiles");
  const title = find(".entry-title");
  const text = find(".entry-text");
  const undo = find(".entry-undo");
  const rawBtn = find(".entry-raw");
  const addBtn = find(".entry-add");
  let editing = -1; // index of the open entry; -1 is a new one
  let beforeDelete = null;

  function show(view) {
    pane.dataset.view = view; // tiles | editor | text
    rawBtn.textContent = view === "text" ? "Show tiles" : "Edit as text";
  }

  function make(tag, className, content) {
    const el = document.createElement(tag);
    el.className = className;
    el.textContent = content;
    return el;
  }

  function tile(entry, index) {
    const name = entry.title || untitled;
    const card = make("article", "entry-tile", "");
    const heading = make("h4", "", "");
    const open = make("button", "entry-open", name); // its click area is the whole tile
    open.type = "button";
    open.setAttribute("aria-label", `Edit ${name}`);
    open.addEventListener("click", () => edit(index));
    heading.append(open);
    const footer = make("footer", "", "");
    const hint = make("span", "entry-edit-hint", "Edit");
    hint.setAttribute("aria-hidden", "true");
    const remove = make("button", "entry-delete", "Delete");
    remove.type = "button";
    remove.setAttribute("aria-label", `Delete ${name}`);
    remove.addEventListener("click", () => {
      const previous = field.value;
      write(parse(previous).filter((_, i) => i !== index));
      beforeDelete = previous;
      undo.hidden = false;
      undo.focus();
    });
    footer.append(hint, remove);
    const body = make("p", entry.text ? "" : "entry-missing", entry.text.slice(0, 600) || missing);
    card.append(heading, body, footer);
    return card;
  }

  // Called after the field was filled or changed from outside too.
  function render() {
    beforeDelete = null;
    undo.hidden = true;
    editing = -1;
    title.value = text.value = "";
    list.replaceChildren(...parse(field.value).map(tile));
    show("tiles");
  }

  function write(entries) {
    field.value = format(entries);
    render();
    onChange();
  }

  function edit(index) {
    const entry = parse(field.value)[index] || { title: "", text: "" };
    editing = index;
    title.value = entry.title;
    text.value = entry.text;
    show("editor");
    text.setSelectionRange(0, 0);
    (index < 0 || !entry.title ? title : text).focus();
    text.scrollTop = 0;
  }

  // Puts the open entry into the list. False: something is missing, and it now has the focus.
  function commit() {
    if (pane.dataset.view !== "editor") return true;
    const entry = { title: title.value.trim(), text: text.value.trim() };
    if (editing < 0 && !entry.title && !entry.text) {
      render();
      return true;
    }
    if (!entry.title || !entry.text) {
      onError();
      (entry.title ? text : title).focus();
      return false;
    }
    const entries = parse(field.value);
    const index = editing < 0 ? entries.length : editing;
    entries[index] = entry;
    write(entries);
    list.children[index]?.scrollIntoView({ block: "nearest" });
    list.children[index]?.querySelector("button").focus({ preventScroll: true });
    return true;
  }

  addBtn.addEventListener("click", () => edit(-1));
  find(".entry-done").addEventListener("click", commit);
  find(".entry-cancel").addEventListener("click", () => {
    render();
    onCancel();
    addBtn.focus();
  });
  rawBtn.addEventListener("click", () => {
    if (pane.dataset.view === "text") return render();
    show("text");
    field.setSelectionRange(0, 0);
    field.focus();
    field.scrollTop = 0;
  });
  undo.addEventListener("click", () => {
    field.value = beforeDelete;
    render();
    onChange();
    addBtn.focus();
  });

  render();
  return { render, commit, count: () => parse(field.value).length };
}
