import { useState } from "react";

const WIDE_ENOUGH_TO_OPEN = "(min-width: 640px)";

/**
 * An on/off choice kept in localStorage. Storage can be unavailable (private mode, blocked
 * cookies); the choice then lasts for this tab only.
 */
export function storedFlag(key: string) {
  return {
    /** Null until the human has chosen. */
    read(): boolean | null {
      try {
        const value = window.localStorage.getItem(key);
        return value === "on" ? true : value === "off" ? false : null;
      } catch {
        return null;
      }
    },
    write(on: boolean): void {
      try {
        window.localStorage.setItem(key, on ? "on" : "off");
      } catch {}
    },
  };
}

/** An island's open state: the human's last choice, else open except on phone-sized screens. */
export function useStoredOpen(key: string): [boolean, (open: boolean) => void] {
  const [flag] = useState(() => storedFlag(key));
  const [open, setOpen] = useState(
    () => flag.read() ?? window.matchMedia(WIDE_ENOUGH_TO_OPEN).matches,
  );
  return [
    open,
    (next) => {
      setOpen(next);
      flag.write(next);
    },
  ];
}
