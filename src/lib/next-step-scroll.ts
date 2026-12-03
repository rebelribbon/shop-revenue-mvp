// Finishing a step swaps a long form for the next step's short panel. The
// browser keeps the old scroll offset, which lands the page somewhere in the
// documents below. Go back to the top, where the next step is shown.
export function showNextStep() {
  if (typeof window !== "undefined")
    window.scrollTo({ top: 0, behavior: "instant" });
}
