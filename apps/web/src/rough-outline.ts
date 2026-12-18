import rough from "roughjs";

const generator = rough.generator();

/** FNV-1a, so a shape keeps the same wobble on every render and in every tab. */
export function seedFromId(id: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % 2147483646 || 1;
}

function roundedRectPath(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): string {
  const radius = Math.min(r, w / 2, h / 2);
  return [
    `M${x + radius} ${y}`,
    `H${x + w - radius}`,
    `Q${x + w} ${y} ${x + w} ${y + radius}`,
    `V${y + h - radius}`,
    `Q${x + w} ${y + h} ${x + w - radius} ${y + h}`,
    `H${x + radius}`,
    `Q${x} ${y + h} ${x} ${y + h - radius}`,
    `V${y + radius}`,
    `Q${x} ${y} ${x + radius} ${y}`,
    "Z",
  ].join(" ");
}

/**
 * SVG path data for a sketchy rounded rectangle inset by `inset`, deterministic for a seed.
 * Roughness stays low so long edges read as hand-drawn without looking broken.
 */
export function roughRoundedRect(
  w: number,
  h: number,
  options: { seed: number; radius: number; inset: number },
): string[] {
  const { seed, radius, inset } = options;
  const drawable = generator.path(
    roundedRectPath(
      inset,
      inset,
      Math.max(1, w - inset * 2),
      Math.max(1, h - inset * 2),
      radius,
    ),
    { seed, roughness: 1.3, bowing: 1.2, preserveVertices: true },
  );
  return generator.toPaths(drawable).map((path) => path.d);
}

const ARROW_HEAD = 13;

/** SVG path data for a hand-drawn circle centred in a `box`-sized square, deterministic for a seed. */
export function roughCircle(
  box: number,
  diameter: number,
  seed: number,
): string[] {
  const drawable = generator.ellipse(box / 2, box / 2, diameter, diameter, {
    seed,
    roughness: 0.7,
    disableMultiStroke: true,
  });
  return generator.toPaths(drawable).map((path) => path.d);
}

/**
 * SVG path data for a hand-drawn arrow along a quadratic curve from `from` to `to`, bowed through
 * `via`, with an open two-stroke head at `to`.
 */
export function roughArrow(
  from: { x: number; y: number },
  via: { x: number; y: number },
  to: { x: number; y: number },
  seed: number,
): string[] {
  const options = { seed, roughness: 0.9, bowing: 1, disableMultiStroke: true };
  const shaft = generator.path(
    `M${from.x} ${from.y} Q${via.x} ${via.y} ${to.x} ${to.y}`,
    options,
  );
  const angle = Math.atan2(to.y - via.y, to.x - via.x);
  const head = (turn: number) =>
    generator.line(
      to.x,
      to.y,
      to.x - Math.cos(angle + turn) * ARROW_HEAD,
      to.y - Math.sin(angle + turn) * ARROW_HEAD,
      options,
    );
  return [shaft, head(0.5), head(-0.5)].flatMap((drawable) =>
    generator.toPaths(drawable).map((path) => path.d),
  );
}
