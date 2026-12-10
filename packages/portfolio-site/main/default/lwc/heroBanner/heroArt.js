/**
 * The hero's art: a grid like an org's schema canvas, with a path of nodes joined at right
 * angles. It is the hero's right column from 900px, a little taller than wide, softened at its
 * edges, and hidden from assistive technology. The nodes glow in turn only while motion is
 * allowed.
 */

/** The drawing's coordinate box. */
export const HERO_ART_VIEWBOX = "0 0 352 396";

const STEP = 44;
const WIDTH = 352;
const HEIGHT = 396;

// The nodes on the grid, in the order the path joins them. Every third is a larger node.
const NODES = [
  [88, 352],
  [176, 352],
  [176, 264],
  [264, 264],
  [264, 176],
  [132, 176],
  [132, 88],
  [220, 88],
  [264, 88]
];

/**
 * The grid lines, the path and the nodes, as plain shapes for the template.
 * @returns {{lines: object[], links: object[], nodes: object[]}} the shapes
 */
export function heroArt() {
  const lines = [];
  for (let x = STEP; x < WIDTH; x += STEP) {
    lines.push({ key: `x${x}`, d: `M${x} 0V${HEIGHT}` });
  }
  for (let y = STEP; y < HEIGHT; y += STEP) {
    lines.push({ key: `y${y}`, d: `M0 ${y}H${WIDTH}` });
  }
  const links = NODES.slice(1).map(([x, y], index) => {
    const [px, py] = NODES[index];
    return { key: `l${index}`, d: `M${px} ${py}H${x}V${y}` };
  });
  const nodes = NODES.map(([x, y], index) => ({
    key: `n${index}`,
    cx: x,
    cy: y,
    r: index % 3 ? 3.5 : 5.5,
    cls: index % 3 ? "art-node" : "art-node art-node-key",
    // Each node starts its glow a little after the one before, so they light in turn.
    style: `animation-delay: ${(index * 0.4).toFixed(1)}s`
  }));
  return { lines, links, nodes };
}
