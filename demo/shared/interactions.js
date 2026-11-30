// Click: the button presses in and its marker swings back into place.
const button = document.querySelector(".sync");
const icon = document.querySelector(".icon");
const pressMs = Number(document.documentElement.dataset.pressMs || 320);

button.addEventListener("click", () => {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    button.animate([{ opacity: 1 }, { opacity: 0.7 }, { opacity: 1 }], { duration: 150, easing: "linear" });
    return;
  }
  button.animate(
    [
      { transform: "scale(1)", easing: "ease-out" },
      { transform: "scale(0.9)", offset: 0.35, easing: "cubic-bezier(0.34, 1.56, 0.64, 1)" },
      { transform: "scale(1)" },
    ],
    { duration: pressMs },
  );
  icon.animate([{ transform: "rotate(-135deg)" }, { transform: "rotate(0deg)" }], { duration: 400, easing: "ease-in-out" });
});
