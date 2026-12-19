import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

const ADD_TO_CHAT_ATTRIBUTE = "data-add-to-chat";

export interface SelectionRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * What a surface offers for its selection: `read` returns it from the surface's own selection, or
 * null when there is nothing to quote.
 *
 * `offer` is for the button beside the selection. It appears when the primary pointer or a key is
 * released, so it never trails a drag, and goes on a new press, a scroll, Escape, or a right-click.
 *
 * `menuOffer` is for the right-click menu. It is read when the right-click lands, before React
 * hears of it, because the right-click itself can change the selection (macOS selects the word
 * under the pointer) and no release precedes the menu.
 */
export function useSelectionOffer<T>(read: () => T | null): {
  offer: T | null;
  menuOffer: T | null;
  dismiss: () => void;
} {
  const readRef = useRef(read);
  readRef.current = read;
  const [offer, setOffer] = useState<T | null>(null);
  const [menuOffer, setMenuOffer] = useState<T | null>(null);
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
    const onPointerUp = (event: PointerEvent) => {
      if (event.button === 0 && !onButton(event)) show();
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
    const onContextMenu = () => {
      cancelAnimationFrame(frame);
      flushSync(() => {
        setMenuOffer(readRef.current());
        setOffer(null);
      });
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("pointerup", onPointerUp, true);
    document.addEventListener("keyup", onKeyUp, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("contextmenu", onContextMenu, true);
    document.addEventListener("selectionchange", onSelectionChange);
    window.addEventListener("scroll", hide, { capture: true, passive: true });
    window.addEventListener("blur", hide);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("pointerup", onPointerUp, true);
      document.removeEventListener("keyup", onKeyUp, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("contextmenu", onContextMenu, true);
      document.removeEventListener("selectionchange", onSelectionChange);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("blur", hide);
    };
  }, []);

  return { offer, menuOffer, dismiss };
}

/** The line the selection ends on, in viewport coordinates. */
export function lastLineRect(range: Range): SelectionRect | null {
  const rects = Array.from(range.getClientRects()).filter(
    (rect) => rect.width > 0 || rect.height > 0,
  );
  const last = rects.at(-1);
  return last ? { left: last.left, right: last.right, top: last.top, bottom: last.bottom } : null;
}
