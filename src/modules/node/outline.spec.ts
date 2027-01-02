import { describe, expect, it } from "vitest"
import { AnyShapeStyle } from "@/common/configs"
import { Position } from "@/common/types"
import { Vector2D } from "@/modules/vector2d"
import {
  crossingsOfCircle,
  distanceOutside,
  NodeOutline,
  outlineOf,
  outwardNormal,
  pointOutside,
  reachOf,
} from "./outline"

const origin = { x: 0, y: 0 }

const rect = (width: number, height: number, borderRadius: number, strokeWidth = 0) =>
  ({ type: "rect", width, height, borderRadius, strokeWidth }) as AnyShapeStyle

// Sorted so that crossings found in any order compare equal.
const sorted = (points: Position[]) =>
  points
    .map(p => [p.x, p.y])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
    .filter((p, i, all) => i === 0 || Math.hypot(p[0] - all[i - 1][0], p[1] - all[i - 1][1]) > 1e-9)

describe("outlineOf", () => {
  it("should make a circle a rectangle whose corners meet, with half its stroke", () => {
    const shape = { type: "circle", radius: 10, strokeWidth: 4 } as AnyShapeStyle
    expect(outlineOf(shape, { x: 1, y: 2 }, 2)).toEqual({
      center: new Vector2D(1, 2),
      halfWidth: 24,
      halfHeight: 24,
      cornerRadiusX: 24,
      cornerRadiusY: 24,
    })
  })

  it("should scale a rectangle with half its stroke", () => {
    expect(outlineOf(rect(60, 20, 3, 4), origin, 2)).toEqual({
      center: new Vector2D(0, 0),
      halfWidth: 64,
      halfHeight: 24,
      cornerRadiusX: 10,
      cornerRadiusY: 10,
    })
  })

  it("should keep the corners of a rectangle sharp under its stroke", () => {
    const outline = outlineOf(rect(60, 20, 0, 4), origin, 1)
    expect([outline.cornerRadiusX, outline.cornerRadiusY]).toEqual([0, 0])
  })

  it.each([
    [16, 0, 16, 10],
    [40, 0, 30, 10],
    [-1, 0, 0, 0],
    [40, 4, 32, 12],
  ])(
    "should clamp a corner radius of %s with a stroke of %s to each half of the rectangle, as SVG does",
    (borderRadius, strokeWidth, x, y) => {
      const outline = outlineOf(rect(60, 20, borderRadius, strokeWidth), origin, 1)
      expect([outline.cornerRadiusX, outline.cornerRadiusY]).toEqual([x, y])
    }
  )
})

describe("distanceOutside", () => {
  const outline = outlineOf(rect(60, 20, 5), origin, 1)

  it.each([
    [{ x: 40, y: 0 }, 10],
    [{ x: 0, y: -12 }, 2],
    [{ x: 0, y: 0 }, -10],
    [{ x: 25, y: 9 }, -1],
    // past the corner, from the center of its circle at 25, 5
    [{ x: 28, y: 9 }, 0],
    [{ x: 31, y: 13 }, 5],
  ])("should measure %o as %s outside", (p, expected) => {
    expect(distanceOutside(outline, p)).toBeCloseTo(expected)
  })
})

describe("outwardNormal", () => {
  const outline = outlineOf(rect(60, 20, 5), { x: 100, y: 100 }, 1)

  it.each([
    [
      { x: 70, y: 100 },
      { x: -1, y: 0 },
    ],
    [
      { x: 100, y: 110 },
      { x: 0, y: 1 },
    ],
    [
      { x: 128, y: 91 },
      { x: 0.6, y: -0.8 },
    ],
  ])("should point out of the outline at %o", (p, expected) => {
    const n = outwardNormal(outline, p)
    expect(n.x).toBeCloseTo(expected.x)
    expect(n.y).toBeCloseTo(expected.y)
  })

  it("should point out of a circle along its radius", () => {
    const circle = outlineOf(
      { type: "circle", radius: 10, strokeWidth: 0 } as AnyShapeStyle,
      origin,
      1
    )
    expect(outwardNormal(circle, { x: 10, y: 0 })).toEqual(new Vector2D(1, 0))
    const n = outwardNormal(circle, { x: -6, y: 8 })
    expect(n.x).toBeCloseTo(-0.6)
    expect(n.y).toBeCloseTo(0.8)
  })
})

describe("reachOf", () => {
  const outline = outlineOf(rect(60, 20, 5), origin, 1)

  it("should reach the sides straight across", () => {
    expect(reachOf(outline, { x: -1, y: 0 })).toBeCloseTo(30)
    expect(reachOf(outline, { x: 0, y: 1 })).toBeCloseTo(10)
  })

  it("should reach the corner diagonally", () => {
    const n = { x: Math.SQRT1_2, y: -Math.SQRT1_2 }
    // the center of the corner circle at 25, -5, plus its radius
    expect(reachOf(outline, n)).toBeCloseTo((25 + 5) * Math.SQRT1_2 + 5)
  })
})

describe("crossingsOfCircle", () => {
  const cross = (outline: NodeOutline, x: number, y: number, radius: number) =>
    sorted(crossingsOfCircle(outline, new Vector2D(x, y), radius))

  it("should cross a side of a rectangle", () => {
    const outline = outlineOf(rect(60, 20, 0), origin, 1)
    expect(cross(outline, -35, 0, 6)).toEqual([
      [-30, -Math.sqrt(11)],
      [-30, Math.sqrt(11)],
    ])
  })

  it("should cross two sides around a corner of a rectangle", () => {
    const outline = outlineOf(rect(60, 20, 0), origin, 1)
    expect(cross(outline, 30, 10, 2)).toEqual([
      [28, 10],
      [30, 8],
    ])
  })

  it("should cross a side and leave out the circles of the corners off the corners", () => {
    const outline = outlineOf(rect(60, 20, 5), origin, 1)
    expect(cross(outline, -32, 0, 4)).toEqual([
      [-30, -Math.sqrt(12)],
      [-30, Math.sqrt(12)],
    ])
  })

  it("should cross a rounded corner", () => {
    const outline = outlineOf(rect(60, 20, 5), origin, 1)
    const crossings = cross(outline, 30, 10, 4)
    expect(crossings).toHaveLength(2)
    for (const [x, y] of crossings) {
      expect(Math.hypot(x - 25, y - 5)).toBeCloseTo(5)
      expect(x).toBeGreaterThan(25)
      expect(y).toBeGreaterThan(5)
    }
  })

  it("should cross a circle", () => {
    const outline = outlineOf(
      { type: "circle", radius: 10, strokeWidth: 0 } as AnyShapeStyle,
      origin,
      1
    )
    expect(cross(outline, 0, 20, Math.sqrt(260)).map(p => p.map(v => +v.toFixed(9)))).toEqual([
      [-8, 6],
      [8, 6],
    ])
  })

  it("should find nothing for a circle clear of the outline", () => {
    const outline = outlineOf(rect(60, 20, 5), origin, 1)
    expect(cross(outline, 100, 0, 10)).toEqual([])
  })
})

describe("beyond a sharp corner", () => {
  const outline = outlineOf(rect(60, 20, 0), origin, 1)

  it("should measure the distance to the corner", () => {
    expect(distanceOutside(outline, { x: 33, y: -14 })).toBeCloseTo(5)
  })

  it("should point away from the corner", () => {
    const n = outwardNormal(outline, { x: 33, y: -14 })
    expect(n.x).toBeCloseTo(0.6)
    expect(n.y).toBeCloseTo(-0.8)
  })
})

describe("pointOutside", () => {
  const at = (degree: number) => {
    const rad = (degree * Math.PI) / 180
    return { x: Math.cos(rad), y: Math.sin(rad) }
  }
  const angles = [...Array(24)].map((_, i) => i * 15)

  it.each([
    ["sharp", rect(200, 20, 0)],
    ["rounded", rect(60, 30, 8)],
    ["round", { type: "circle", radius: 16, strokeWidth: 0 } as AnyShapeStyle],
  ])("should give a point at the distance from a %s outline in any direction", (_, shape) => {
    const outline = outlineOf(shape, origin, 1)
    for (const u of angles.map(at)) {
      for (const distance of [0, 6, 50]) {
        const { point, normal } = pointOutside(outline, u, distance)
        expect(distanceOutside(outline, point)).toBeCloseTo(distance, 9)
        expect(point.cross(Vector2D.fromObject(u))).toBeCloseTo(0)
        // Farther by as much along the normal.
        const farther = normal.multiplyScalar(5).add(point)
        expect(distanceOutside(outline, farther)).toBeCloseTo(distance + 5)
      }
    }
  })

  it("should give a point at the distance from an elliptical corner", () => {
    // The whole node is an ellipse with the radii 40 and 10.
    const outline = outlineOf(rect(80, 20, 40), origin, 1)
    for (const u of angles.map(at)) {
      const { point } = pointOutside(outline, u, 6)
      const nearest = Math.min(
        ...[...Array(7200)].map((_, i) => {
          const t = (i * Math.PI) / 3600
          return Math.hypot(40 * Math.cos(t) - point.x, 10 * Math.sin(t) - point.y)
        })
      )
      expect(nearest).toBeCloseTo(6, 3)
    }
  })

  it("should move the point back from the outline along the direction with a negative distance", () => {
    const outline = outlineOf(rect(200, 20, 0), origin, 1)
    const u = at(30)
    const along = (distance: number) =>
      pointOutside(outline, u, distance).point.dot(Vector2D.fromObject(u))
    expect(along(0)).toBeCloseTo(20)
    expect(along(-6)).toBeCloseTo(14)
    expect(along(-26)).toBeCloseTo(-6)
  })
})

describe("an outline with elliptical corners", () => {
  // The corner on the bottom right is an ellipse around 14, 0 with the radii 16 and 10.
  const outline = outlineOf(rect(60, 20, 16), origin, 1)
  const onCorner = (t: number) => ({ x: 14 + 16 * Math.cos(t), y: 10 * Math.sin(t) })

  it.each([0.3, 0.8, 1.2])("should put the point at %s along a corner on the outline", t => {
    expect(distanceOutside(outline, onCorner(t))).toBeCloseTo(0)
  })

  it("should tell the inside of a corner from the outside", () => {
    expect(distanceOutside(outline, { x: 26, y: 6 })).toBeLessThan(0)
    expect(distanceOutside(outline, { x: 28, y: 8 })).toBeGreaterThan(0)
  })

  it("should point out of a corner across the ellipse", () => {
    const t = 0.8
    const n = outwardNormal(outline, onCorner(t))
    // perpendicular to the tangent of the ellipse
    expect(n.x * -16 * Math.sin(t) + n.y * 10 * Math.cos(t)).toBeCloseTo(0)
    expect(n.length()).toBeCloseTo(1)
    expect(n.x).toBeGreaterThan(0)
    expect(n.y).toBeGreaterThan(0)
  })

  it("should reach a corner diagonally", () => {
    const n = { x: Math.SQRT1_2, y: Math.SQRT1_2 }
    const farthest = Math.max(
      ...[...Array(1001)].map((_, i) => {
        const p = onCorner(((Math.PI / 2) * i) / 1000)
        return p.x * n.x + p.y * n.y
      })
    )
    expect(reachOf(outline, n)).toBeCloseTo(farthest, 4)
  })

  it("should cross a corner on the ellipse", () => {
    const crossings = sorted(crossingsOfCircle(outline, new Vector2D(30, 10), 6))
    expect(crossings).toHaveLength(2)
    for (const [x, y] of crossings) {
      expect(distanceOutside(outline, { x, y })).toBeCloseTo(0)
      expect(Math.hypot(x - 30, y - 10)).toBeCloseTo(6)
    }
  })

  it("should find the crossing at the start of a step along a corner", () => {
    // It crosses the corner at its right end, where the search along it starts.
    const crossings = sorted(crossingsOfCircle(outline, new Vector2D(36, 0), 6))
    expect(crossings).toContainEqual([30, expect.closeTo(0)])
  })
})
