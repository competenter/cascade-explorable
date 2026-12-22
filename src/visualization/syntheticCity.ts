import type { DisplayPoint, ScenePoint } from "./citySceneModel";

export type BuildingFamily = "courtyard" | "slab" | "stepped" | "tower" | "sawtooth";
export interface SyntheticBuilding {
  id: string;
  blockId: string;
  family: BuildingFamily;
  position: ScenePoint;
  width: number;
  depth: number;
  height: number;
  rotation: number;
  stories: number;
  tone: number;
}

function hash(text: string): number {
  let value = 2166136261;
  for (let index = 0; index < text.length; index += 1) value = Math.imul(value ^ text.charCodeAt(index), 16777619);
  return value >>> 0;
}

const families: BuildingFamily[] = ["courtyard", "slab", "stepped", "tower", "sawtooth"];
const palette = [0x78817f, 0x8a8981, 0x6b7b7d, 0x9a9487, 0x727879, 0x8a7f78, 0x6d7770];

/** Stable, non-semantic synthetic lots derived only from the declared 6×4 grid. */
export function createSyntheticBuildings(positions: Record<string, DisplayPoint>): SyntheticBuilding[] {
  const buildings: SyntheticBuilding[] = [];
  for (let row = 0; row < 3; row += 1) for (let column = 0; column < 5; column += 1) {
    const corners = [`J-${row}-${column}`, `J-${row}-${column + 1}`, `J-${row + 1}-${column}`, `J-${row + 1}-${column + 1}`]
      .map((id) => positions[id]).filter((point): point is DisplayPoint => Boolean(point));
    if (corners.length !== 4) continue;
    const centerX = corners.reduce((sum, point) => sum + point.x, 0) / 4;
    const centerZ = corners.reduce((sum, point) => sum + point.y, 0) / 4;
    const blockId = `BLK-${String(row + 1).padStart(2, "0")}-${String(column + 1).padStart(2, "0")}`;
    const worldX = (centerX - 410) * 0.055;
    const worldZ = (centerZ - 280) * 0.055;
    for (let lot = 0; lot < 4; lot += 1) {
      const id = `${blockId}-LOT-${String(lot + 1).padStart(2, "0")}`;
      const value = hash(id);
      const width = 1.22 + (value % 52) / 100;
      const depth = 1.16 + ((value >>> 7) % 50) / 100;
      const height = 0.92 + ((value >>> 13) % 280) / 100;
      const offsetX = (lot % 2 === 0 ? -1 : 1) * (1.25 + width * 0.28);
      const offsetZ = (lot < 2 ? -1 : 1) * (1.2 + depth * 0.28);
      buildings.push({
        id,
        blockId,
        family: families[(value >>> 19) % families.length]!,
        position: { x: worldX + offsetX, y: 0, z: worldZ + offsetZ },
        width,
        depth,
        height,
        rotation: ((value >>> 3) % 9 - 4) * 0.018,
        stories: Math.max(3, Math.round(height / 0.22)),
        tone: palette[(value >>> 23) % palette.length]!
      });
    }
  }
  return buildings.sort((a, b) => a.id.localeCompare(b.id));
}

export function syntheticBuildingSignature(buildings: SyntheticBuilding[]): string {
  return buildings.map(({ id, family, position, width, depth, height }) =>
    `${id}:${family}:${position.x.toFixed(3)},${position.z.toFixed(3)}:${width.toFixed(2)},${depth.toFixed(2)},${height.toFixed(2)}`
  ).join("|");
}
