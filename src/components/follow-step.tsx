"use client";
import { useEffect, useRef } from "react";

/**
 * Keeps the RO's current step in view when it changes in place. Saving a
 * step refreshes the page without a navigation, so the browser keeps its
 * old scroll position while the finished step's form collapses above it,
 * and the owner lands somewhere further down (usually the documents).
 * First load is left alone.
 */
export function FollowStep({ step }: { step: string }) {
  const marker = useRef<HTMLSpanElement>(null);
  const previous = useRef(step);
  useEffect(() => {
    if (previous.current === step) return;
    previous.current = step;
    const panel = marker.current?.closest("section");
    if (!panel) return;
    const top = panel.getBoundingClientRect().top;
    // Only move when the step is out of view.
    if (top < 0 || top > window.innerHeight * 0.6)
      panel.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [step]);
  return <span ref={marker} hidden />;
}
