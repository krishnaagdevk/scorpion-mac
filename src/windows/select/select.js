const box = document.getElementById("box");
const note = document.getElementById("note");
if (new URLSearchParams(location.search).get("ownPointer")) document.body.classList.add("own-pointer");

let start = null;
let done = false;

const areaTo = (event) => ({
  x: Math.min(start.x, event.clientX),
  y: Math.min(start.y, event.clientY),
  width: Math.abs(event.clientX - start.x),
  height: Math.abs(event.clientY - start.y),
});

addEventListener("contextmenu", (event) => {
  event.preventDefault();
  window.screenSelect.cancel();
});
addEventListener("pointerdown", (event) => {
  if (done || event.button !== 0) return;
  start = { x: event.clientX, y: event.clientY };
  document.body.setPointerCapture(event.pointerId);
});
addEventListener("pointermove", (event) => {
  if (!start || done) return;
  const area = areaTo(event);
  Object.assign(box.style, {
    display: "block",
    left: `${area.x}px`,
    top: `${area.y}px`,
    width: `${area.width}px`,
    height: `${area.height}px`,
  });
});
addEventListener("pointerup", async (event) => {
  if (!start || done) return;
  const area = areaTo(event);
  start = null;
  if (area.width < 8 || area.height < 8) return void (box.style.display = "none");
  done = true;
  box.style.display = "none"; // not in the picture that gets read
  note.textContent = "Reading…";
  note.textContent = await window.screenSelect.done(area);
});
