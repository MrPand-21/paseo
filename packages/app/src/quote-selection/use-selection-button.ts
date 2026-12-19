import { useCallback, useEffect, useRef, useState } from "react";

const ADD_TO_CHAT_ATTRIBUTE = "data-add-to-chat";

export interface SelectionRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * What a surface offers once the user has finished selecting: `read` returns it from the surface's
 * own selection, or null when there is nothing to quote. The offer appears when a pointer or key
 * is released, so it never trails a drag, and goes on a new press, a scroll, or Escape.
 */
export function useSelectionOffer<T>(read: () => T | null): {
  offer: T | null;
  dismiss: () => void;
} {
  const readRef = useRef(read);
  readRef.current = read;
  const [offer, setOffer] = useState<T | null>(null);
  const dismiss = useCallback(() => setOffer(null), []);

  useEffect(() => {
    let frame = 0;
    const hide = () => {
      cancelAnimationFrame(frame);
      setOffer(null);
    };
    const show = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setOffer(readRef.current()));
    };
    const onButton = (event: Event) =>
      event.target instanceof Element &&
      event.target.closest(`[${ADD_TO_CHAT_ATTRIBUTE}]`) !== null;
    const onPointerDown = (event: PointerEvent) => {
      if (event.button === 0 && !onButton(event)) hide();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") hide();
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key !== "Escape") show();
    };
    const onSelectionChange = () => {
      if (window.getSelection()?.isCollapsed) hide();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("pointerup", show, true);
    document.addEventListener("keyup", onKeyUp, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("selectionchange", onSelectionChange);
    window.addEventListener("scroll", hide, { capture: true, passive: true });
    window.addEventListener("blur", hide);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("pointerup", show, true);
      document.removeEventListener("keyup", onKeyUp, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("selectionchange", onSelectionChange);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("blur", hide);
    };
  }, []);

  return { offer, dismiss };
}

/** The line the selection ends on, in viewport coordinates. */
export function lastLineRect(range: Range): SelectionRect | null {
  const rects = Array.from(range.getClientRects()).filter(
    (rect) => rect.width > 0 || rect.height > 0,
  );
  const last = rects.at(-1);
  return last ? { left: last.left, right: last.right, top: last.top, bottom: last.bottom } : null;
}
