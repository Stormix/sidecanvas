import geistLatinUrl from "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?url";
import { DefaultFontFaces, type Editor, type TLFontFace } from "tldraw";

/** The chrome face, declared for shapes too so SVG exports of agent cards embed it. */
export const GEIST_FONT_FACE: TLFontFace = {
  family: "Geist Variable",
  src: { url: geistLatinUrl, format: "woff2" },
  weight: "100 900",
  style: "normal",
};

/** The bubble, the empty-board hint and the cards all speak in tldraw's draw font. */
export function loadHandwritingFonts(editor: Editor): void {
  editor.fonts.requestFonts([
    DefaultFontFaces.tldraw_draw.normal.normal,
    DefaultFontFaces.tldraw_draw.normal.bold,
  ]);
}
