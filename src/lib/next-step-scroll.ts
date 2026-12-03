// Finishing a step swaps a long form for the next step's short panel. The
// scroll position stays where the form was, which lands the page somewhere
// in the documents below. Go back to the top, where the next step is shown.
// The app scrolls inside its <main> pane on desktop and the window on
// phones, so reset both.
export function showNextStep() {
  if (typeof document === "undefined") return;
  document
    .getElementById("main-content")
    ?.scrollTo({ top: 0, behavior: "instant" });
  window.scrollTo({ top: 0, behavior: "instant" });
}
