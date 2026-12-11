/**
 * A hidden-line drawing of a few solids, as SVG, with no library.
 *
 * WHY THIS EXISTS. The site's pictures of the device were CSS slabs: boxes
 * rotated in 3D with a gradient on each side, which read as a mock-up rather
 * than as the thing. A technical drawing is what a reader of a datasheet
 * trusts, and it is cheap to make honestly: the device is a panel, a board and
 * a camera, all boxes and short cylinders, so a renderer for convex solids is
 * enough, and it draws from dimensions rather than from an artist's guess.
 *
 * HOW IT DRAWS. Orthographic, so every plane maps to the screen by an affine
 * transform, which lets one face carry a raster image (the lock screen) with a
 * single SVG matrix. Faces are back-face culled and filled opaque, so a face
 * hides whatever was drawn before it. What is drawn first is settled per part,
 * not per face: two convex solids that do not touch are separated by a plane,
 * and for boxes and prisms one of their own faces is that plane, which gives a
 * front-to-back order that a depth sort gets wrong for a large panel and the
 * small parts behind it.
 *
 * It runs at build time for the static frame and in the browser for motion,
 * from the same code, so the moving drawing is the static one turned.
 */

export type Vec3 = readonly [number, number, number]
export type Vec2 = readonly [number, number]

/** An element that must exist: a geometry bug stops the build, never draws nonsense. */
function at<T>(xs: readonly T[], i: number): T {
  const x = xs[i]
  if (x === undefined) throw new Error(`drawing: no element ${String(i)} of ${String(xs.length)}`)
  return x
}

/** An image laid on a face: the face's corners take the image's corners. */
export interface FaceImage {
  readonly href: string
  readonly w: number
  readonly h: number
}

export interface Face {
  /** Corners wound counter-clockwise seen from outside the solid. */
  readonly pts: readonly Vec3[]
  readonly cls?: string
  readonly image?: FaceImage
}

export interface Part {
  readonly name: string
  readonly faces: readonly Face[]
  /** CSS class for every face without its own. */
  readonly cls?: string
  /** Drawn with its seams hidden and its silhouette outlined: cylinders. */
  readonly round?: boolean
  /** Where the part travels when the drawing is exploded, in mm. */
  readonly explode?: Vec3
  /** The part's current displacement, applied before viewing. */
  readonly offset?: Vec3
}

export interface Camera {
  /** Degrees about the vertical axis; negative shows the right-hand side. */
  readonly yaw: number
  /** Degrees about the horizontal axis; positive shows the top. */
  readonly pitch: number
  /** Screen pixels per millimetre. */
  readonly scale: number
}

interface Plane {
  readonly n: Vec3
  readonly d: number
  readonly visible: boolean
}

export interface DrawnFace {
  readonly cls: string
  readonly image?: FaceImage
  /** How directly the face turns to the light, -1 to 1. */
  readonly lit: number
  readonly pts: readonly Vec2[]
}

export interface DrawnPart {
  readonly name: string
  readonly round: boolean
  readonly faces: readonly DrawnFace[]
  readonly planes: readonly Plane[]
  readonly verts: readonly Vec3[]
  readonly box: readonly [number, number, number, number]
  readonly depth: number
}

const rad = (d: number): number => (d * Math.PI) / 180

export function box(
  name: string,
  [x, y, z]: Vec3,
  [w, h, d]: Vec3,
  opts: Partial<Omit<Part, 'name' | 'faces'>> = {}
): Part {
  const x0 = x - w / 2
  const x1 = x + w / 2
  const y0 = y - h / 2
  const y1 = y + h / 2
  const z0 = z - d / 2
  const z1 = z + d / 2
  return {
    name,
    ...opts,
    faces: [
      {
        pts: [
          [x0, y0, z1],
          [x1, y0, z1],
          [x1, y1, z1],
          [x0, y1, z1],
        ],
      },
      {
        pts: [
          [x1, y0, z0],
          [x0, y0, z0],
          [x0, y1, z0],
          [x1, y1, z0],
        ],
      },
      {
        pts: [
          [x0, y1, z1],
          [x1, y1, z1],
          [x1, y1, z0],
          [x0, y1, z0],
        ],
      },
      {
        pts: [
          [x0, y0, z0],
          [x1, y0, z0],
          [x1, y0, z1],
          [x0, y0, z1],
        ],
      },
      {
        pts: [
          [x1, y0, z1],
          [x1, y0, z0],
          [x1, y1, z0],
          [x1, y1, z1],
        ],
      },
      {
        pts: [
          [x0, y0, z0],
          [x0, y0, z1],
          [x0, y1, z1],
          [x0, y1, z0],
        ],
      },
    ],
  }
}

/** A prism of `n` sides along an axis, centred at `c`: a cylinder, drawn. */
export function prism(
  name: string,
  c: Vec3,
  r: number,
  len: number,
  axis: 'x' | 'y' | 'z',
  n: number,
  opts: Partial<Omit<Part, 'name' | 'faces'>> = {}
): Part {
  const ring = (t: number): Vec3[] =>
    Array.from({ length: n }, (_, i): Vec3 => {
      const a = (2 * Math.PI * i) / n
      const u = r * Math.cos(a)
      const v = r * Math.sin(a)
      if (axis === 'z') return [c[0] + u, c[1] + v, c[2] + t]
      if (axis === 'x') return [c[0] + t, c[1] + u, c[2] + v]
      return [c[0] + u, c[1] + t, c[2] + v]
    })
  const a = ring(len / 2)
  const b = ring(-len / 2)
  const faces: Face[] = [{ pts: a }, { pts: [...b].reverse() }]
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n
    faces.push({ pts: [at(b, i), at(b, j), at(a, j), at(a, i)] })
  }
  // About y the ring winds the other way, so every face turns inside out.
  const outward = axis === 'y' ? faces.map((f) => ({ ...f, pts: [...f.pts].reverse() })) : faces
  return { name, round: true, ...opts, faces: outward }
}

/** Rotate by yaw about y, then pitch about x. */
function view([x, y, z]: Vec3, yaw: number, pitch: number): Vec3 {
  const cy = Math.cos(yaw)
  const sy = Math.sin(yaw)
  const x1 = cy * x + sy * z
  const z1 = -sy * x + cy * z
  const cp = Math.cos(pitch)
  const sp = Math.sin(pitch)
  return [x1, cp * y - sp * z1, sp * y + cp * z1]
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

/** Every part at an assembly state: 0 assembled, 1 fully exploded. */
export function assemble(parts: readonly Part[], t: number): Part[] {
  return parts.map((p) => {
    const e = p.explode ?? [0, 0, 0]
    return { ...p, offset: [e[0] * t, e[1] * t, e[2] * t] }
  })
}

export function project(parts: readonly Part[], cam: Camera): DrawnPart[] {
  const yaw = rad(cam.yaw)
  const pitch = rad(cam.pitch)
  const drawn: DrawnPart[] = []
  for (const part of parts) {
    const off = part.offset ?? [0, 0, 0]
    const faces: DrawnFace[] = []
    const planes: Plane[] = []
    const verts: Vec3[] = []
    let depth = 0
    for (const face of part.faces) {
      const v = face.pts.map(([x, y, z]) => view([x + off[0], y + off[1], z + off[2]], yaw, pitch))
      for (const p of v) {
        depth += p[2]
        verts.push(p)
      }
      const [v0, v1, v2] = v as [Vec3, Vec3, Vec3]
      const n = cross(sub(v1, v0), sub(v2, v0))
      const len = Math.hypot(n[0], n[1], n[2]) || 1
      const unit: Vec3 = [n[0] / len, n[1] / len, n[2] / len]
      const visible = unit[2] > 1e-6
      planes.push({ n: unit, d: unit[0] * v0[0] + unit[1] * v0[1] + unit[2] * v0[2], visible })
      if (!visible) continue
      faces.push({
        cls: face.cls ?? part.cls ?? 'f',
        ...(face.image === undefined ? {} : { image: face.image }),
        // Light from the upper left and in front.
        lit: unit[0] * -0.35 + unit[1] * 0.6 + unit[2] * 0.72,
        pts: v.map(([x, y]): Vec2 => [x * cam.scale, -y * cam.scale]),
      })
    }
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    for (const [x, y] of verts) {
      x0 = Math.min(x0, x)
      y0 = Math.min(y0, y)
      x1 = Math.max(x1, x)
      y1 = Math.max(y1, y)
    }
    drawn.push({
      name: part.name,
      round: part.round === true,
      faces,
      planes,
      verts,
      box: [x0, y0, x1, y1],
      depth: depth / Math.max(1, verts.length),
    })
  }
  return order(drawn)
}

/**
 * Whether `a` must be drawn before `b`. A face's plane has its own part on
 * the inside, so a whole part outside it is separated from that part, and the
 * face's direction says which side the viewer is on.
 */
function behind(a: DrawnPart, b: DrawnPart): boolean {
  const eps = 0.02
  const side = (p: Vec3, pl: Plane): number =>
    pl.n[0] * p[0] + pl.n[1] * p[1] + pl.n[2] * p[2] - pl.d
  for (const pl of b.planes) {
    if (!pl.visible && a.verts.every((p) => side(p, pl) >= -eps)) return true
  }
  for (const pl of a.planes) {
    if (pl.visible && b.verts.every((p) => side(p, pl) >= -eps)) return true
  }
  return false
}

/**
 * Far to near. Parts that do not overlap on screen need no order; the rest
 * are sorted topologically, with depth breaking ties and any cycle.
 */
function order(drawn: DrawnPart[]): DrawnPart[] {
  const n = drawn.length
  const after: number[][] = drawn.map(() => [])
  const before = drawn.map(() => 0)
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const A = at(drawn, i)
      const B = at(drawn, j)
      if (
        A.box[2] < B.box[0] ||
        B.box[2] < A.box[0] ||
        A.box[3] < B.box[1] ||
        B.box[3] < A.box[1]
      ) {
        continue
      }
      const ab = behind(A, B)
      const ba = behind(B, A)
      if (ab && !ba) {
        at(after, i).push(j)
        before[j] = (before[j] ?? 0) + 1
      } else if (ba && !ab) {
        at(after, j).push(i)
        before[i] = (before[i] ?? 0) + 1
      }
    }
  }
  const out: DrawnPart[] = []
  const done = new Array<boolean>(n).fill(false)
  const deeper = (i: number, pick: number): boolean =>
    pick === -1 || at(drawn, i).depth < at(drawn, pick).depth
  while (out.length < n) {
    let pick = -1
    for (let i = 0; i < n; i += 1) if (!done[i] && before[i] === 0 && deeper(i, pick)) pick = i
    if (pick === -1) for (let i = 0; i < n; i += 1) if (!done[i] && deeper(i, pick)) pick = i
    done[pick] = true
    out.push(at(drawn, pick))
    for (const j of at(after, pick)) before[j] = (before[j] ?? 0) - 1
  }
  return out
}

/** Where a 3D point on a displaced part lands on screen. */
export function anchor(point: Vec3, offset: Vec3, cam: Camera): Vec2 {
  const [x, y] = view(
    [point[0] + offset[0], point[1] + offset[1], point[2] + offset[2]],
    rad(cam.yaw),
    rad(cam.pitch)
  )
  return [x * cam.scale, -y * cam.scale]
}

const n1 = (n: number): number => Math.round(n * 10) / 10
const n5 = (n: number): number => Math.round(n * 1e5) / 1e5
const path = (pts: readonly Vec2[]): string =>
  'M' + pts.map(([x, y]) => `${String(n1(x))} ${String(n1(y))}`).join('L') + 'Z'

/**
 * What a drawing is made of, as data: the page renders these as SVG elements
 * with classes, never as markup in a string, so the same list serves the
 * static frame and the moving one and no inline style is ever emitted.
 */
export type Prim =
  | { readonly k: 'path'; readonly cls: string; readonly d: string }
  | {
      readonly k: 'image'
      readonly href: string
      readonly w: number
      readonly h: number
      readonly m: readonly number[]
    }
  | {
      readonly k: 'text'
      readonly cls: string
      readonly x: number
      readonly y: number
      readonly angle: number
      readonly text: string
    }
  | {
      readonly k: 'circle'
      readonly cls: string
      readonly x: number
      readonly y: number
      readonly r: number
    }

/** Convex hull of 2D points: a round part's outline. */
function hull(points: readonly Vec2[]): Vec2[] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const turn = (o: Vec2, a: Vec2, b: Vec2): number =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const half = (pts: Vec2[]): Vec2[] => {
    const out: Vec2[] = []
    for (const q of pts) {
      while (out.length > 1 && turn(at(out, out.length - 2), at(out, out.length - 1), q) <= 0) {
        out.pop()
      }
      out.push(q)
    }
    return out
  }
  const lower = half(p)
  const upper = half(p.reverse())
  return lower.slice(0, -1).concat(upper.slice(0, -1))
}

function tone(lit: number): string {
  if (lit > 0.62) return ''
  return lit > 0.2 ? ' t1' : ' t2'
}

/** The drawing's elements, far parts first. */
export function prims(parts: readonly DrawnPart[]): Prim[] {
  const out: Prim[] = []
  for (const part of parts) {
    for (const f of part.faces) {
      const d = path(f.pts)
      if (f.image !== undefined) {
        // Faces wind bottom-left, bottom-right, top-right, top-left; an
        // image's origin is its top-left, x along the bottom edge.
        const [p0, p1, , p3] = f.pts as [Vec2, Vec2, Vec2, Vec2]
        const { href, w, h } = f.image
        out.push({
          k: 'image',
          href,
          w,
          h,
          m: [
            (p1[0] - p0[0]) / w,
            (p1[1] - p0[1]) / w,
            (p0[0] - p3[0]) / h,
            (p0[1] - p3[1]) / h,
            p3[0],
            p3[1],
          ].map(n5),
        })
        out.push({ k: 'path', cls: 'edge', d })
      } else {
        out.push({ k: 'path', cls: `${f.cls}${tone(f.lit)}${part.round ? ' soft' : ''}`, d })
      }
    }
    if (part.round && part.faces.length > 0) {
      out.push({ k: 'path', cls: 'edge', d: path(hull(part.faces.flatMap((f) => f.pts))) })
    }
  }
  return out
}

export function bounds(parts: readonly DrawnPart[]): {
  x0: number
  y0: number
  x1: number
  y1: number
} {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const part of parts) {
    for (const f of part.faces) {
      for (const [x, y] of f.pts) {
        x0 = Math.min(x0, x)
        y0 = Math.min(y0, y)
        x1 = Math.max(x1, x)
        y1 = Math.max(y1, y)
      }
    }
  }
  return { x0, y0, x1, y1 }
}

/**
 * A dimension between two points, offset along a direction in 3D: extension
 * lines, the dimension line with its arrowheads, and the figure set along it.
 */
export function dimension(
  a: Vec3,
  b: Vec3,
  dir: Vec3,
  gap: number,
  label: string,
  cam: Camera,
  offset: Vec3 = [0, 0, 0]
): Prim[] {
  const along = (p: Vec3, k: number): Vec2 =>
    anchor([p[0] + dir[0] * k, p[1] + dir[1] * k, p[2] + dir[2] * k], offset, cam)
  const a0 = along(a, 2)
  const a1 = along(a, gap + 3)
  const b0 = along(b, 2)
  const b1 = along(b, gap + 3)
  const p = along(a, gap)
  const q = along(b, gap)
  const dx = q[0] - p[0]
  const dy = q[1] - p[1]
  const len = Math.hypot(dx, dy) || 1
  const ux = dx / len
  const uy = dy / len
  const seg = (u: Vec2, v: Vec2): string =>
    `M${String(n1(u[0]))} ${String(n1(u[1]))}L${String(n1(v[0]))} ${String(n1(v[1]))}`
  const head = (x: number, y: number, s: number): string =>
    path([
      [x, y],
      [x + s * (ux * 7 + uy * 2.2), y + s * (uy * 7 - ux * 2.2)],
      [x + s * (ux * 7 - uy * 2.2), y + s * (uy * 7 + ux * 2.2)],
    ])
  let angle = (Math.atan2(dy, dx) * 180) / Math.PI
  if (angle > 90) angle -= 180
  if (angle < -90) angle += 180
  // The figure sits on the side of the line away from the part.
  const away = along(a, gap + 1)
  const side = Math.sign((away[0] - p[0]) * -uy + (away[1] - p[1]) * ux) || 1
  return [
    { k: 'path', cls: 'dim-ext', d: seg(a0, a1) + seg(b0, b1) },
    { k: 'path', cls: 'dim-line', d: seg(p, q) },
    { k: 'path', cls: 'dim-head', d: head(p[0], p[1], 1) + head(q[0], q[1], -1) },
    {
      k: 'text',
      cls: 'dim-text',
      x: n1((p[0] + q[0]) / 2 - uy * side * 12),
      y: n1((p[1] + q[1]) / 2 + ux * side * 12),
      angle: n1(angle),
      text: label,
    },
  ]
}
