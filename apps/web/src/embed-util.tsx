import { ExternalLink, FileCode, Globe, RotateCw } from "lucide-react";
import { useState } from "react";
import {
  EmbedShapeUtil,
  HTMLContainer,
  type TLEmbedShape,
  useEditor,
  useIsEditing,
  useSvgExportContext,
  useValue,
} from "tldraw";
import {
  EMBED_BAR_HEIGHT,
  EMBED_META_KEY,
  readEmbedMeta,
  repoPathOf,
} from "@sidecanvas/shared/embed";
import { Button } from "@/components/ui/button";
import { useStopCanvas } from "./card-shell";
import { boardBase } from "./hosted";
import "./embed.css";

const RADIUS = 10;

/**
 * Same permissions for every page: scripts, forms and popups, never top navigation or downloads
 * without a click. `allow-same-origin` only when the page has its own origin: on the board's
 * origin it could lift its own sandbox, and repo files are opaque anyway (the server sends a CSP
 * sandbox).
 */
const BASE_SANDBOX = [
  "allow-scripts",
  "allow-forms",
  "allow-popups",
  "allow-popups-to-escape-sandbox",
  "allow-downloads",
];

function isWebEmbed(shape: TLEmbedShape): boolean {
  return shape.meta[EMBED_META_KEY] !== undefined;
}

/** What the iframe loads: repo files go through this board's /repo/ route. */
function frameSource(url: string): string {
  return url.startsWith("/") ? `${boardBase}${url}` : url;
}

function sandboxFor(src: string): string {
  let sameOrigin = true;
  try {
    sameOrigin = new URL(src, location.href).origin === location.origin;
  } catch {
    // An unparsable URL gets the strictest sandbox.
  }
  return (
    sameOrigin ? BASE_SANDBOX : [...BASE_SANDBOX, "allow-same-origin"]
  ).join(" ");
}

function subtitleOf(url: string): string {
  const repo = repoPathOf(url);
  if (repo !== null) return repo;
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname === "/" ? "" : parsed.pathname}`;
  } catch {
    return url;
  }
}

/**
 * tldraw's embed shape, plus the live web frame the agent's `embed` tool makes (shapes with
 * `meta.embed`): a title bar with reload and open-in-new-tab, and the page in a sandboxed iframe
 * that takes input after a double-click, as tldraw embeds do. Other embeds render as before. Type,
 * props and migrations are tldraw's, so the sync schema is unchanged.
 */
export class SidecanvasEmbedUtil extends EmbedShapeUtil {
  override component(shape: TLEmbedShape) {
    if (!isWebEmbed(shape)) return super.component(shape);
    return <WebEmbed shape={shape} />;
  }

  override getText(shape: TLEmbedShape): string {
    return readEmbedMeta(shape.meta).title ?? shape.props.url;
  }

  override getAriaDescriptor(shape: TLEmbedShape): string | undefined {
    if (!isWebEmbed(shape)) return super.getAriaDescriptor(shape);
    return `Live page: ${readEmbedMeta(shape.meta).title ?? shape.props.url}`;
  }

  override getIndicatorPath(shape: TLEmbedShape): Path2D {
    if (!isWebEmbed(shape)) return super.getIndicatorPath(shape);
    const path = new Path2D();
    path.roundRect(0, 0, shape.props.w, shape.props.h, RADIUS);
    return path;
  }
}

function WebEmbed({ shape }: { shape: TLEmbedShape }) {
  const editor = useEditor();
  const isEditing = useIsEditing(shape.id);
  const isExporting = useSvgExportContext() !== null;
  const isSelected = useValue(
    "sidecanvas embed selected",
    () => editor.getOnlySelectedShapeId() === shape.id,
    [editor, shape.id],
  );
  const [reloads, setReloads] = useState(0);
  const { w, h, url } = shape.props;
  const meta = readEmbedMeta(shape.meta);
  const src = frameSource(url);
  const sandbox = sandboxFor(src);
  const isRepo = repoPathOf(url) !== null;
  const subtitle = subtitleOf(url);
  const title = meta.title ?? subtitle;
  const Icon = isRepo ? FileCode : Globe;

  const stopCanvas = useStopCanvas();

  return (
    <HTMLContainer
      className='sc-ui sc-embed'
      data-interactive={isEditing || undefined}
      style={{ width: w, height: h, borderRadius: RADIUS }}>
      <div className='sc-embed__bar' style={{ height: EMBED_BAR_HEIGHT }}>
        <Icon className='sc-embed__icon' aria-hidden='true' />
        <span className='sc-embed__title'>{title}</span>
        {subtitle !== title && (
          <span className='sc-embed__subtitle'>{subtitle}</span>
        )}
        <span className='sc-embed__spacer' />
        {!isExporting && isSelected && !isEditing && (
          <span className='sc-embed__hint'>Double-click to use</span>
        )}
        {!isExporting && (
          <>
            <Button
              variant='ghost'
              size='icon-xs'
              aria-label='Reload the page'
              title='Reload'
              {...stopCanvas}
              onClick={() => setReloads((n) => n + 1)}>
              <RotateCw />
            </Button>
            <Button
              variant='ghost'
              size='icon-xs'
              aria-label='Open in a new tab'
              title='Open in a new tab'
              {...stopCanvas}
              onClick={() => window.open(src, "_blank", "noopener,noreferrer")}>
              <ExternalLink />
            </Button>
          </>
        )}
      </div>
      {isExporting ? (
        <div className='sc-embed__placeholder'>
          <Icon aria-hidden='true' />
          <span>{subtitle}</span>
        </div>
      ) : (
        <iframe
          key={`${meta.rev}:${reloads}`}
          className='sc-embed__frame'
          title={title}
          src={src}
          sandbox={sandbox}
          referrerPolicy='strict-origin-when-cross-origin'
          allow='clipboard-write; fullscreen'
          tabIndex={isEditing ? 0 : -1}
          draggable={false}
          style={{
            height: Math.max(0, h - EMBED_BAR_HEIGHT),
            pointerEvents: isEditing ? "auto" : "none",
          }}
        />
      )}
    </HTMLContainer>
  );
}
