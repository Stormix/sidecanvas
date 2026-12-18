import {
  DEFAULT_THEME,
  type Editor,
  react,
  type TLDefaultColor,
  type TLThemes,
} from "tldraw";

const GROUND_DARK = "#121214";

const HUMAN_PINK_DARK: TLDefaultColor = {
  ...DEFAULT_THEME.colors.dark["light-red"],
  solid: "#ff8fab",
  fill: "#ff8fab",
  linedFill: "#ff7598",
  pattern: "#d9708a",
  semi: "#3a2430",
  noteFill: "#ff8fab",
  noteText: "#2a0f18",
  frameHeadingStroke: "#7a3a4c",
  frameHeadingFill: "#3a2430",
  frameStroke: "#7a3a4c",
  frameFill: "#1a1316",
};

const HUMAN_PINK_LIGHT: TLDefaultColor = {
  ...DEFAULT_THEME.colors.light["light-red"],
  solid: "#e8577f",
  fill: "#e8577f",
  linedFill: "#f07a9a",
  pattern: "#f28aa6",
  semi: "#fbdde5",
  noteFill: "#ffb3c6",
  noteText: "#2a0f18",
};

const AGENT_SKY_DARK: TLDefaultColor = {
  ...DEFAULT_THEME.colors.dark["light-blue"],
  solid: "#7dd3fc",
  fill: "#7dd3fc",
  semi: "#15212a",
  noteFill: "#1d4258",
  noteText: "#e6f5ff",
  frameHeadingStroke: "#2f6b8c",
  frameHeadingFill: "#15212a",
  frameStroke: "#2f6b8c",
  frameFill: "#10171d",
};

/** tldraw's palette with the human's pink and the agent's sky; everything else stays default. */
export const themes: Partial<TLThemes> = {
  default: {
    ...DEFAULT_THEME,
    colors: {
      light: { ...DEFAULT_THEME.colors.light, "light-red": HUMAN_PINK_LIGHT },
      dark: {
        ...DEFAULT_THEME.colors.dark,
        background: GROUND_DARK,
        negativeSpace: GROUND_DARK,
        "light-red": HUMAN_PINK_DARK,
        "light-blue": AGENT_SKY_DARK,
      },
    },
  },
};

/** Mirrors tldraw's color mode onto `<html class="dark">`, which drives the shadcn tokens. */
export function syncDocumentTheme(editor: Editor): () => void {
  return react("sidecanvas document theme", () => {
    const dark = editor.user.getIsDarkMode();
    document.documentElement.classList.toggle("dark", dark);
    document.documentElement.style.colorScheme = dark ? "dark" : "light";
  });
}

export function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
