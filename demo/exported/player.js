// Runs FrameSleuth output in the demo markup, without the original motion.css or interactions.js.
//   ?css=<path to motion.css>   or   ?js=<path to motion.waapi.js>
//   &trigger=load|hover|click   (match the trigger the motion was captured with)
const params = new URLSearchParams(location.search);
const trigger = params.get("trigger") ?? "load";
const button = document.querySelector(".sync");

function local(path) {
  const url = new URL(path, location.href);
  if (url.origin !== location.origin) throw new Error("Only files from this server can be loaded");
  return url.href;
}

function onTrigger(run) {
  if (trigger === "click") button.addEventListener("click", run);
  else if (trigger === "hover") button.addEventListener("pointerenter", run);
  else run();
}

// A click is captured with the pointer already resting on the button, so the hover
// resting state is context for the click motion rather than part of it.
if (trigger === "click") {
  const hover = document.createElement("link");
  hover.rel = "stylesheet";
  hover.href = "../shared/hover.css";
  await new Promise((resolve) => {
    hover.onload = resolve;
    document.head.append(hover);
  });
}

if (params.has("css")) {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = local(params.get("css"));
  await new Promise((resolve, reject) => {
    link.onload = resolve;
    link.onerror = () => reject(new Error(`Could not load ${link.href}`));
    document.head.append(link);
  });
  if (trigger !== "load") {
    onTrigger(() => {
      document.body.classList.remove("framesleuth-play");
      void document.body.offsetWidth; // restart the CSS animations
      document.body.classList.add("framesleuth-play");
    });
  }
} else if (params.has("js")) {
  const { play } = await import(local(params.get("js")));
  onTrigger(() => play(document));
} else {
  document.querySelector(".sub").textContent = "Pass ?css= or ?js= with a FrameSleuth export.";
}
