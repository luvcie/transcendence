import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";

/**
 * Builds box geometry into flat arrays so a whole set of boxes becomes one
 * mesh and one draw call. UVs are face-local coordinates measured in `cell`
 * units, which the block shader turns into crisp outlines on every cell edge:
 * the "made of tetromino minos" look without any texture.
 */
export class BoxBuilder {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly uvs: number[] = [];
  private readonly colors: number[] = [];
  private readonly indices: number[] = [];

  /**
   * `hidden` skips faces nobody can see, one bit per face in the order
   * +x, -x, +y, -y, +z, -z.
   */
  box(cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, color: readonly [number, number, number], cell = 1, hidden = 0): this {
    const faces: [number, number, number, number, number, number, number, number, number][] = [
      // normal,        u axis,        v axis
      [1, 0, 0, 0, 0, -1, 0, 1, 0],
      [-1, 0, 0, 0, 0, 1, 0, 1, 0],
      [0, 1, 0, 1, 0, 0, 0, 0, -1],
      [0, -1, 0, 1, 0, 0, 0, 0, 1],
      [0, 0, 1, 1, 0, 0, 0, 1, 0],
      [0, 0, -1, -1, 0, 0, 0, 1, 0],
    ];
    const h = [hx, hy, hz];
    for (const [face, [nx, ny, nz, ux, uy, uz, vx, vy, vz]] of faces.entries()) {
      if (hidden & (1 << face)) continue;
      const base = this.positions.length / 3;
      const n = [nx, ny, nz], u = [ux, uy, uz], v = [vx, vy, vz];
      // Extents of the face along u and v.
      const eu = Math.abs(ux) * hx + Math.abs(uy) * hy + Math.abs(uz) * hz;
      const ev = Math.abs(vx) * hx + Math.abs(vy) * hy + Math.abs(vz) * hz;
      for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        this.positions.push(
          cx + n[0]! * h[0]! + u[0]! * su * eu + v[0]! * sv * ev,
          cy + n[1]! * h[1]! + u[1]! * su * eu + v[1]! * sv * ev,
          cz + n[2]! * h[2]! + u[2]! * su * eu + v[2]! * sv * ev,
        );
        this.normals.push(nx, ny, nz);
        this.uvs.push(((su + 1) * eu) / cell, ((sv + 1) * ev) / cell);
        this.colors.push(color[0], color[1], color[2], 1);
      }
      // u × v = n for every face, so (0, 1, 2) runs counter-clockwise seen
      // from outside; Babylon's default front face is the reverse order.
      this.indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
    }
    return this;
  }

  build(): VertexData {
    const data = new VertexData();
    data.positions = this.positions;
    data.normals = this.normals;
    data.uvs = this.uvs;
    data.colors = this.colors;
    data.indices = this.indices;
    return data;
  }
}

export function hexColor(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
