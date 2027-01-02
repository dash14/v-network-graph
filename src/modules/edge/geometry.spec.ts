import { describe, expect, it } from "vitest"
import { AnyShapeStyle, MarkerStyle, ShapeStyle } from "@/common/configs"
import { Position } from "@/common/types"
import { Curve, EdgeLayoutPoint } from "@/models/edge"
import { distanceOutside, outlineOf } from "@/modules/node/outline"
import * as V2D from "@/modules/vector2d"
import { Vector2D } from "@/modules/vector2d"
import {
  calculateEdgeGeometry,
  edgeLengthOf,
  edgePathOf,
  EdgeGeometry,
  EdgeGeometryInput,
  pointAlongEdge,
} from "./geometry"

const shape = { type: "circle", radius: 16, strokeWidth: 0 } as ShapeStyle

const noMarker: MarkerStyle = {
  type: "none",
  width: 5,
  height: 5,
  margin: -1,
  offset: 0,
  units: "strokeWidth",
  color: null,
}
const arrow: MarkerStyle = { ...noMarker, type: "arrow" }

const edge = { source: "node1", target: "node2" }

function single(): EdgeLayoutPoint {
  return { edge, pointInGroup: 0, groupWidth: 0 }
}

function input(overrides: Partial<EdgeGeometryInput> = {}): EdgeGeometryInput {
  return {
    source: { x: 0, y: 0 },
    target: { x: 100, y: 0 },
    sourceShape: shape,
    targetShape: shape,
    layoutPoint: single(),
    summarized: false,
    line: { normalWidth: 2, source: noMarker, target: noMarker },
    type: "straight",
    margin: null,
    keepOrder: "clock",
    selfLoop: undefined,
    scale: 1,
    ...overrides,
  }
}

function distance(a: Position, b: Position) {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

// The length of the arc from a to b around a center, both on its circle, the short way.
function arcBetween(center: Position, a: Position, b: Position) {
  const angle = Math.abs(
    Math.atan2(a.y - center.y, a.x - center.x) - Math.atan2(b.y - center.y, b.x - center.x)
  )
  return Math.min(angle, 2 * Math.PI - angle) * distance(a, center)
}

const point = { type: "circle", radius: 0, strokeWidth: 0 } as ShapeStyle

describe("calculateEdgeGeometry", () => {
  describe("straight edge", () => {
    it("should draw between the centers of the nodes without margins", () => {
      const g = calculateEdgeGeometry(input())

      expect(g.origin).toEqual({ p1: { x: 0, y: 0 }, p2: { x: 100, y: 0 } })
      expect(g.position).toBe(g.origin)
      expect(g.curve).toBeUndefined()
      expect(g.loop).toBeUndefined()
    })

    // A graph drawing the nodes ahead of the layouts draws such an edge between the centers itself.
    it.each([
      ["clock", shape, 1],
      [
        "vertical",
        { type: "rect", width: 30, height: 10, borderRadius: 2, strokeWidth: 1 } as ShapeStyle,
        1,
      ],
      ["horizontal", shape, 2],
    ] as const)(
      "should draw between the centers with no marker, margin or edge beside it, kept in %s order",
      (keepOrder, nodeShape, scale) => {
        const ends = { source: { x: 40, y: 30 }, target: { x: -20, y: -70 } }
        const g = calculateEdgeGeometry(
          input({ ...ends, keepOrder, sourceShape: nodeShape, targetShape: nodeShape, scale })
        )

        expect(g.position).toEqual({ p1: ends.source, p2: ends.target })
      }
    )

    it("should place the labels between the outlines of the nodes", () => {
      const g = calculateEdgeGeometry(input())

      expect(g.labelPosition).toEqual({ p1: { x: 16, y: 0 }, p2: { x: 84, y: 0 } })
    })

    it("should start at the outlines of the nodes plus the margin", () => {
      const g = calculateEdgeGeometry(input({ margin: 4 }))

      expect(g.position).toEqual({ p1: { x: 20, y: 0 }, p2: { x: 80, y: 0 } })
    })

    it("should leave room for a marker sized by the stroke width", () => {
      const line = { normalWidth: 2, source: noMarker, target: arrow }
      const g = calculateEdgeGeometry(input({ line }))

      // (margin -1 + width 5) * stroke width 2 + node radius 16
      expect(g.position).toEqual({ p1: { x: 16, y: 0 }, p2: { x: 76, y: 0 } })
    })

    it("should leave room for a marker sized in user space", () => {
      const target: MarkerStyle = { ...arrow, units: "userSpaceOnUse" }
      const line = { normalWidth: 2, source: noMarker, target }
      const g = calculateEdgeGeometry(input({ line }))

      expect(g.position).toEqual({ p1: { x: 16, y: 0 }, p2: { x: 80, y: 0 } })
    })

    it.each([
      ["source", { sourceShape: point, line: { normalWidth: 2, source: noMarker, target: arrow } }],
      ["target", { targetShape: point, line: { normalWidth: 2, source: arrow, target: noMarker } }],
    ])("should leave the end at a %s node of no size where it is", (end, overrides) => {
      const g = calculateEdgeGeometry(input(overrides))

      const kept = end === "source" ? g.position.p1 : g.position.p2
      const moved = end === "source" ? g.position.p2 : g.position.p1
      expect(kept).toEqual(end === "source" ? { x: 0, y: 0 } : { x: 100, y: 0 })
      // the marker (-1 + 5) * 2 and the radius 16
      expect(distance(moved, end === "source" ? { x: 100, y: 0 } : { x: 0, y: 0 })).toBe(24)
    })

    it("should scale the margins and the node outlines", () => {
      const g = calculateEdgeGeometry(input({ margin: 4, scale: 0.5 }))

      expect(g.position).toEqual({ p1: { x: 10, y: 0 }, p2: { x: 90, y: 0 } })
      expect(g.labelPosition).toEqual({ p1: { x: 8, y: 0 }, p2: { x: 92, y: 0 } })
    })

    it("should shift an edge in a group of edges sideways", () => {
      const layoutPoint = { edge, pointInGroup: 0, groupWidth: 4 }
      const g = calculateEdgeGeometry(input({ layoutPoint }))

      expect(Math.abs(g.origin.p1.y)).toBeCloseTo(2)
      expect(g.origin.p1.y).toBeCloseTo(g.origin.p2.y)
      expect(g.origin.p1.x).toBeCloseTo(0)
      expect(g.origin.p2.x).toBeCloseTo(100)
    })

    it("should still give finite positions without a layout point", () => {
      const g = calculateEdgeGeometry(input({ layoutPoint: undefined }))

      const points = [g.origin, g.labelPosition, g.position].flatMap(l => [l.p1, l.p2])
      expect(points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true)
    })
  })

  const rect = {
    type: "rect",
    width: 32,
    height: 24,
    borderRadius: 0,
    strokeWidth: 0,
  } as ShapeStyle
  describe.each([
    { type: "straight", nodeShape: shape },
    { type: "curve", nodeShape: shape },
    { type: "straight", nodeShape: rect },
    { type: "curve", nodeShape: rect },
  ] as const)(
    "$type edges between $nodeShape.type nodes at the same position",
    ({ type, nodeShape }) => {
      const at = (pointInGroup: number) =>
        calculateEdgeGeometry(
          input({
            type,
            target: { x: 0, y: 0 },
            sourceShape: nodeShape,
            targetShape: nodeShape,
            layoutPoint: { edge, pointInGroup, groupWidth: 10 },
            margin: 4,
          })
        )

      it("should be drawn as parallel horizontal lines", () => {
        const [first, second] = [at(0), at(10)]

        expect([first.curve, second.curve]).toEqual([undefined, undefined])
        for (const { position } of [first, second]) {
          expect(position.p1.y).toBe(position.p2.y)
          expect(position.p1.x).not.toBeCloseTo(position.p2.x)
        }
        expect([first.position.p1.y, second.position.p1.y]).toEqual([-5, 5])
      })
    }
  )

  describe("curved edge", () => {
    const layoutPoint = { edge, pointInGroup: 0, groupWidth: 4 }

    it("should curve through the shifted center of the edge", () => {
      const g = calculateEdgeGeometry(input({ type: "curve", layoutPoint }))

      expect(g.origin).toEqual({ p1: { x: 0, y: 0 }, p2: { x: 100, y: 0 } })
      expect(g.position).toBe(g.origin)
      expect(g.curve).toBeDefined()
      expect(g.curve!.center.x).toBeCloseTo(50)
      expect(Math.abs(g.curve!.center.y)).toBeCloseTo(2)
      expect(g.curve!.control.length).toBeGreaterThan(0)
      expect(g.loop).toBeUndefined()
    })

    it("should keep the endpoints on the circle when margins apply", () => {
      const g = calculateEdgeGeometry(input({ type: "curve", layoutPoint, margin: 4 }))
      const { center, radius } = g.curve!.circle

      expect(distance(g.position.p1, center)).toBeCloseTo(radius)
      expect(distance(g.position.p2, center)).toBeCloseTo(radius)
      expect(g.position.p1.x).toBeGreaterThan(0)
      expect(g.position.p2.x).toBeLessThan(100)
    })

    it.each([
      ["outward", layoutPoint],
      ["the other way", { edge, pointInGroup: 4, groupWidth: 4 }],
    ])("should move the ends into the arc along a curve bent %s", (_, layoutPoint) => {
      const g = calculateEdgeGeometry(input({ type: "curve", layoutPoint, margin: 4 }))
      const { center } = g.curve!.circle

      // the node radius 16 plus the margin 4, along the circle
      expect(arcBetween(center, g.origin.p1, g.position.p1)).toBeCloseTo(20)
      expect(arcBetween(center, g.origin.p2, g.position.p2)).toBeCloseTo(20)
      expect(g.position.p1.x).toBeGreaterThan(0)
      expect(g.position.p2.x).toBeLessThan(100)
    })

    it("should scale the margins along a curve", () => {
      const g = calculateEdgeGeometry(input({ type: "curve", layoutPoint, margin: 4, scale: 2 }))
      const { center } = g.curve!.circle

      // The margin is straight, so slightly longer along the circle.
      expect(arcBetween(center, g.origin.p1, g.position.p1)).toBeCloseTo(40, 1)
      expect(arcBetween(center, g.origin.p2, g.position.p2)).toBeCloseTo(40, 1)
    })

    it.each([
      ["a curve", layoutPoint],
      ["the middle edge of a group", { edge, pointInGroup: 2, groupWidth: 4 }],
    ])("should leave the end at a node of no size where it is on %s", (_, layoutPoint) => {
      const atTarget = calculateEdgeGeometry(
        input({
          type: "curve",
          layoutPoint,
          targetShape: point,
          line: { normalWidth: 2, source: arrow, target: noMarker },
        })
      )
      const atSource = calculateEdgeGeometry(
        input({
          type: "curve",
          layoutPoint,
          sourceShape: point,
          line: { normalWidth: 2, source: noMarker, target: arrow },
        })
      )

      expect(atTarget.position.p1.x).toBeGreaterThan(0)
      expect(atTarget.position.p2.x).toBeCloseTo(100)
      expect(atTarget.position.p2.y).toBeCloseTo(0)
      expect(atSource.position.p1.x).toBeCloseTo(0)
      expect(atSource.position.p1.y).toBeCloseTo(0)
      expect(atSource.position.p2.x).toBeLessThan(100)
    })

    describe.each([
      ["a circle", { type: "circle", radius: 16, strokeWidth: 0 }],
      ["a rectangle", { type: "rect", width: 60, height: 20, borderRadius: 0, strokeWidth: 0 }],
      [
        "a tall rectangle",
        { type: "rect", width: 20, height: 60, borderRadius: 4, strokeWidth: 2 },
      ],
    ])("between nodes of %s", (_, nodeShape) => {
      const shape = nodeShape as ShapeStyle
      const nodes = { source: { x: 0, y: 0 }, target: { x: 120, y: 50 } }
      const curveOf = (bend: number, width: number, overrides: Partial<EdgeGeometryInput> = {}) => {
        const marker: MarkerStyle = { ...arrow, units: "userSpaceOnUse", width, margin: 0 }
        return calculateEdgeGeometry(
          input({
            ...nodes,
            type: "curve",
            sourceShape: shape,
            targetShape: shape,
            layoutPoint: {
              edge,
              pointInGroup: bend > 0 ? 0 : -2 * bend,
              groupWidth: 2 * Math.abs(bend),
            },
            line: { normalWidth: 2, source: marker, target: marker },
            ...overrides,
          })
        )
      }
      // A marker goes on straight from the end, away from the control point next to it.
      const tipOf = (g: EdgeGeometry, end: "p1" | "p2", length: number) => {
        const p = g.position[end]
        const control = g.curve!.control.at(end === "p1" ? 0 : -1)!
        const along = V2D.multiplyScalar(V2D.subtract(p, control), length / distance(p, control))
        return V2D.add(p, along)
      }

      it.each([
        [10, 8],
        [-10, 20],
        [30, 8],
        [-50, 20],
      ])(
        "should put the tips of markers on the outlines, bent by %s with markers of %s",
        (bend, width) => {
          const g = curveOf(bend, width)
          for (const [end, node] of [
            ["p1", nodes.source],
            ["p2", nodes.target],
          ] as const) {
            const outline = outlineOf(shape, node, 1)
            expect(distanceOutside(outline, tipOf(g, end, width))).toBeCloseTo(0)
            expect(distanceOutside(outline, g.position[end])).toBeGreaterThan(0)
          }
        }
      )

      it.each([20, 40])(
        "should keep a marker of %s touching the outline, if not with its tip",
        width => {
          const g = curveOf(30, width)
          for (const [end, node] of [
            ["p1", nodes.source],
            ["p2", nodes.target],
          ] as const) {
            const outline = outlineOf(shape, node, 1)
            const closest = Math.min(
              ...[...Array(1001)].map((_, i) =>
                distanceOutside(outline, tipOf(g, end, (width * i) / 1000))
              )
            )
            expect(closest).toBeGreaterThan(-1e-9)
            expect(closest).toBeCloseTo(0, 1)
          }
        }
      )

      it("should scale the nodes and the markers", () => {
        const g = curveOf(30, 5, { scale: 2, target: { x: 240, y: 100 } })
        expect(distanceOutside(outlineOf(shape, nodes.source, 2), tipOf(g, "p1", 10))).toBeCloseTo(
          0
        )
      })

      it("should take the ends into the nodes with a negative margin", () => {
        const g = curveOf(30, 0, { margin: -5 })
        const plain = curveOf(30, 0)
        expect(distanceOutside(outlineOf(shape, nodes.source, 1), plain.position.p1)).toBeCloseTo(0)
        expect(arcBetween(g.curve!.circle.center, plain.position.p1, g.position.p1)).toBeCloseTo(5)
        expect(distanceOutside(outlineOf(shape, nodes.source, 1), g.position.p1)).toBeLessThan(0)
      })
    })

    it.each([0, 0.2, 1])("should keep the margin from a node with a radius of %s", radius => {
      const small = { type: "circle", radius, strokeWidth: 0 } as ShapeStyle
      const g = calculateEdgeGeometry(
        input({
          type: "curve",
          layoutPoint: { edge, pointInGroup: 0, groupWidth: 60 },
          sourceShape: small,
          targetShape: small,
          margin: 15,
        })
      )
      for (const end of ["p1", "p2"] as const) {
        const d = distance(g.origin[end], g.position[end])
        expect(d).toBeGreaterThan(15)
        expect(d).toBeLessThan(15 + radius + 0.5)
      }
    })

    it.each([
      ["a point", point],
      ["a vertical line", { type: "rect", width: 0, height: 20, borderRadius: 0, strokeWidth: 0 }],
      [
        "a horizontal line",
        { type: "rect", width: 30, height: 0, borderRadius: 0, strokeWidth: 0 },
      ],
    ])("should draw a curve from %s in any direction", (_, nodeShape) => {
      for (let degree = 0; degree < 360; degree += 7) {
        const rad = (degree * Math.PI) / 180
        const source = { x: 1000.1, y: -333.3 }
        const target = { x: source.x + 200 * Math.cos(rad), y: source.y + 200 * Math.sin(rad) }
        const g = calculateEdgeGeometry(
          input({
            source,
            target,
            type: "curve",
            layoutPoint: { edge, pointInGroup: 0, groupWidth: 40 },
            sourceShape: nodeShape as ShapeStyle,
            targetShape: nodeShape as ShapeStyle,
            margin: 10,
          })
        )
        expect(g.curve).toBeDefined()
      }
    })

    it("should draw a short line when a node covers the whole circle of the curve", () => {
      const large = { type: "circle", radius: 300, strokeWidth: 0 } as ShapeStyle
      const g = calculateEdgeGeometry(
        input({
          type: "curve",
          layoutPoint: { edge, pointInGroup: 0, groupWidth: 60 },
          sourceShape: large,
          margin: 1,
        })
      )
      expect(g.curve).toBeUndefined()
      expect(distance(g.position.p1, g.position.p2)).toBeCloseTo(0.5)
    })

    it("should draw the middle edge of a group straight", () => {
      const middle = { edge, pointInGroup: 2, groupWidth: 4 }
      const g = calculateEdgeGeometry(input({ type: "curve", layoutPoint: middle }))

      expect(g.curve).toBeUndefined()
      expect(g.position).toEqual({ p1: { x: 0, y: 0 }, p2: { x: 100, y: 0 } })
    })

    it("should draw a short line at the center when the margins pass each other", () => {
      const g = calculateEdgeGeometry(
        input({ type: "curve", layoutPoint, target: { x: 40, y: 0 }, margin: 20 })
      )

      expect(g.curve).toBeUndefined()
      expect(g.position.p1.x).toBeCloseTo(20)
      expect(Math.abs(g.position.p1.y)).toBeCloseTo(2)
      expect(distance(g.position.p1, g.position.p2)).toBeCloseTo(0.5)
    })

    it("should draw a short line at the center when the margins pass each other by over half the circle", () => {
      // The margins, 26 at each end, overshoot this arc of about 12.9 by more than half its circle.
      const g = calculateEdgeGeometry(
        input({ type: "curve", layoutPoint, target: { x: 12, y: 0 }, margin: 10 })
      )

      expect(g.curve).toBeUndefined()
      expect(g.position.p1.x).toBeCloseTo(6)
      expect(Math.abs(g.position.p1.y)).toBeCloseTo(2)
      expect(distance(g.position.p1, g.position.p2)).toBeCloseTo(0.5)
    })

    it("should draw straight between nodes at the same position", () => {
      const g = calculateEdgeGeometry(input({ type: "curve", layoutPoint, target: { x: 0, y: 0 } }))

      expect(g.curve).toBeUndefined()
      expect(g.position).toBe(g.origin)
    })

    it("should draw an edge whose layout point is gone as the middle of its group", () => {
      const g = calculateEdgeGeometry(input({ type: "curve", layoutPoint: undefined }))
      const middle = calculateEdgeGeometry(
        input({ type: "curve", layoutPoint: { edge, pointInGroup: 20, groupWidth: 40 } })
      )

      expect(g.position).toEqual(middle.position)
    })

    it("should draw summarized edges straight between the centers", () => {
      const g = calculateEdgeGeometry(input({ type: "curve", layoutPoint, summarized: true }))

      expect(g.curve).toBeUndefined()
      expect(g.origin).toEqual({ p1: { x: 0, y: 0 }, p2: { x: 100, y: 0 } })
    })
  })

  describe("self-loop edge", () => {
    const node = { x: 0, y: 0 }
    const selfLoop = { radius: 12, offset: 6, angle: 270, isClockwise: true }
    const loopEdge = { source: "node1", target: "node1" }
    const loopInput = (overrides: Partial<EdgeGeometryInput> = {}) =>
      input({
        source: node,
        target: node,
        layoutPoint: { edge: loopEdge, pointInGroup: 0, groupWidth: 0 },
        selfLoop,
        ...overrides,
      })

    it("should draw an arc beside the node in the direction of the angle", () => {
      const g = calculateEdgeGeometry(loopInput())

      expect(g.origin).toEqual({ p1: node, p2: node })
      expect(g.curve).toBeUndefined()
      expect(g.loop!.radius).toEqual([12, 12])
      // angle 270 points left, at offset 6 from the outline at -16
      expect(g.loop!.center.x).toBeCloseTo(-22)
      expect(g.loop!.center.y).toBeCloseTo(0)
      expect(distance(g.position.p1, g.loop!.center)).toBeCloseTo(12)
      expect(distance(g.position.p2, g.loop!.center)).toBeCloseTo(12)
      expect(g.loop!.isClockwise).toBe(true)
    })

    it("should draw a summarized loop where a single one is", () => {
      const layoutPoint = { edge: loopEdge, pointInGroup: 8, groupWidth: 16 }
      const g = calculateEdgeGeometry(loopInput({ layoutPoint, summarized: true }))
      expect(g).toEqual(calculateEdgeGeometry(loopInput()))
      // Not summarized, the loop is drawn wider.
      expect(calculateEdgeGeometry(loopInput({ layoutPoint })).loop!.radius).toEqual([16, 16])
    })

    it("should start the arc at the outline of the node with a marker", () => {
      // A marker of no size, which only makes the edge start at the outline.
      const marker: MarkerStyle = { ...arrow, units: "userSpaceOnUse", margin: -5 }
      const line = { normalWidth: 2, source: marker, target: marker }
      const g = calculateEdgeGeometry(loopInput({ selfLoop: { ...selfLoop, offset: 0 }, line }))

      expect(distance(g.position.p1, node)).toBeCloseTo(16)
      expect(distance(g.position.p2, node)).toBeCloseTo(16)
    })

    it("should draw a counter-clockwise loop from the other end", () => {
      const cw = calculateEdgeGeometry(loopInput({ selfLoop: { ...selfLoop, offset: 0 } }))
      const ccw = calculateEdgeGeometry(
        loopInput({ selfLoop: { ...selfLoop, offset: 0, isClockwise: false } })
      )

      expect(ccw.loop!.isClockwise).toBe(false)
      // Both go around the far side of the loop.
      expect(cw.loop!.isLargeArc).toBe(true)
      expect(ccw.loop!.isLargeArc).toBe(true)
      expect(ccw.position.p1.x).toBeCloseTo(cw.position.p2.x)
      expect(ccw.position.p1.y).toBeCloseTo(cw.position.p2.y)
      expect(ccw.position.p2.x).toBeCloseTo(cw.position.p1.x)
      expect(ccw.position.p2.y).toBeCloseTo(cw.position.p1.y)
    })

    it("should start a counter-clockwise loop with a marker from the other crossing", () => {
      const marker: MarkerStyle = { ...arrow, units: "userSpaceOnUse", margin: -5 }
      const line = { normalWidth: 2, source: marker, target: marker }
      const loopWith = (isClockwise: boolean) =>
        calculateEdgeGeometry(
          loopInput({ selfLoop: { ...selfLoop, offset: 0, isClockwise }, line })
        )
      const cw = loopWith(true)
      const ccw = loopWith(false)

      expect(ccw.position.p1.x).toBeCloseTo(cw.position.p2.x)
      expect(ccw.position.p1.y).toBeCloseTo(cw.position.p2.y)
      expect(ccw.position.p2.x).toBeCloseTo(cw.position.p1.x)
      expect(ccw.position.p2.y).toBeCloseTo(cw.position.p1.y)
    })

    it("should draw a loop clear of the node from the side nearest it, even with a marker", () => {
      const marker: MarkerStyle = { ...arrow, units: "userSpaceOnUse", margin: -5 }
      const line = { normalWidth: 2, source: marker, target: marker }
      const g = calculateEdgeGeometry(loopInput({ selfLoop: { ...selfLoop, offset: 30 }, line }))
      const plain = calculateEdgeGeometry(loopInput({ selfLoop: { ...selfLoop, offset: 30 } }))

      expect(g.position).toEqual(plain.position)
    })

    it("should draw a loop whose layout point is gone as the first of its group", () => {
      const g = calculateEdgeGeometry(loopInput({ layoutPoint: undefined }))

      expect(g.loop!.radius).toEqual([12, 12])
    })

    it("should widen the loop for each edge in the group", () => {
      const layoutPoint = { edge: loopEdge, pointInGroup: 4, groupWidth: 4 }
      const g = calculateEdgeGeometry(loopInput({ layoutPoint }))

      expect(g.loop!.radius).toEqual([14, 14])
      // Moved away as much, it reaches the same point at the node as the first loop.
      expect(g.loop!.center.x).toBeCloseTo(-24)
    })

    it.each([true, false])(
      "should start a loop without a marker 1 degree to each side of the node, clockwise %s",
      isClockwise => {
        const g = calculateEdgeGeometry(loopInput({ selfLoop: { ...selfLoop, isClockwise } }))
        const { center } = g.loop!

        // The radius toward the node points right, from the center at x -22.
        const rad = (Math.PI / 180) * (isClockwise ? 1 : -1)
        expect(g.position.p1.x).toBeCloseTo(center.x + 12 * Math.cos(rad))
        expect(g.position.p1.y).toBeCloseTo(12 * Math.sin(rad))
        expect(g.position.p2.y).toBeCloseTo(-12 * Math.sin(rad))
      }
    )

    it("should start the arc at the scaled outline of the node", () => {
      const marker: MarkerStyle = { ...arrow, units: "userSpaceOnUse", margin: -5 }
      const line = { normalWidth: 2, source: marker, target: marker }
      const g = calculateEdgeGeometry(
        loopInput({ selfLoop: { ...selfLoop, offset: 0 }, line, scale: 2 })
      )

      expect(distance(g.position.p1, node)).toBeCloseTo(32)
      expect(distance(g.position.p2, node)).toBeCloseTo(32)
    })

    // A marker at an end of a loop, which goes on straight from the end along the loop.
    const markerAt = (g: EdgeGeometry, end: "p1" | "p2", length: number) => {
      const { center, isClockwise } = g.loop!
      const p = g.position[end]
      const along = V2D.rotate(
        V2D.multiplyScalar(V2D.subtract(p, center), 1 / distance(p, center)),
        (Math.PI / 2) * (isClockwise ? 1 : -1) * (end === "p1" ? -1 : 1)
      )
      return (t: number) => ({ x: p.x + along.x * length * t, y: p.y + along.y * length * t })
    }
    it.each([true, false])(
      "should move the start of a loop away from the node by its scaled margin, clockwise %s",
      isClockwise => {
        // A marker 5 in user space at the source only.
        const marker: MarkerStyle = { ...arrow, units: "userSpaceOnUse", margin: 0 }
        const at = (line: EdgeGeometryInput["line"]) =>
          calculateEdgeGeometry(
            loopInput({ selfLoop: { ...selfLoop, offset: 0, isClockwise }, line, scale: 2 })
          )
        const outline: MarkerStyle = { ...marker, margin: -5 }
        const plain = at({ normalWidth: 2, source: outline, target: outline })
        const g = at({ normalWidth: 2, source: marker, target: outline })
        // The marker at each end reaches the outline of the node with its tip.
        expect(distance(markerAt(g, "p1", 10)(1), node)).toBeCloseTo(32)
        expect(distance(g.position.p1, node)).toBeGreaterThan(32)
        expect(g.position.p2).toEqual(plain.position.p2)

        const toTarget = at({ normalWidth: 2, source: outline, target: marker })
        expect(distance(markerAt(toTarget, "p2", 10)(1), node)).toBeCloseTo(32)
        expect(distance(toTarget.position.p2, node)).toBeGreaterThan(32)
      }
    )

    const longLoopAt = (offset: number, width: number) =>
      calculateEdgeGeometry(
        loopInput({
          selfLoop: { ...selfLoop, offset },
          line: {
            normalWidth: 2,
            source: { ...arrow, units: "userSpaceOnUse", width, margin: 0 },
            target: { ...arrow, units: "userSpaceOnUse", width, margin: 0 },
          },
        })
      )
    const longLoop = (width: number) => longLoopAt(selfLoop.offset, width)

    it("should keep a long marker out of the node up to its tip", () => {
      // Long, but short enough to reach the node.
      const marker = markerAt(longLoop(14), "p2", 14)

      expect(distance(marker(1), node)).toBeCloseTo(16)
      for (let t = 0; t < 1; t += 0.05) {
        expect(distance(marker(t), node)).toBeGreaterThan(16 - 1e-9)
      }
    })

    it.each([25, 40])(
      "should put a marker of %s, too long to reach the node, past it touching its outline",
      length => {
        // At 25 a tip would still be on the outline, but on its far side.
        const g = longLoop(length)
        const marker = markerAt(g, "p2", length)
        const closest = Math.min(...[...Array(101)].map((_, i) => distance(marker(i / 100), node)))

        expect(closest).toBeCloseTo(16, 2)
        // Longer, it stays there.
        const longer = longLoop(60).position.p2
        expect(longer.x).toBeCloseTo(g.position.p2.x)
        expect(longer.y).toBeCloseTo(g.position.p2.y)
      }
    )

    it("should take the ends into the node along the loop with a negative margin", () => {
      // Markers of no size, which make the ends start at the outline.
      const outline: MarkerStyle = { ...arrow, units: "userSpaceOnUse", width: 5, margin: -5 }
      const line = { normalWidth: 2, source: outline, target: outline }
      const plain = calculateEdgeGeometry(loopInput({ line }))
      const g = calculateEdgeGeometry(loopInput({ line, margin: -4 }))
      const { center } = g.loop!

      expect(arcBetween(center, plain.position.p1, g.position.p1)).toBeCloseTo(4)
      expect(arcBetween(center, plain.position.p2, g.position.p2)).toBeCloseTo(4)
      expect(distance(g.position.p1, node)).toBeLessThan(16)
      expect(distance(g.position.p2, node)).toBeLessThan(16)
    })

    it("should keep both ends of a loop touching the node apart with long markers", () => {
      const ends = (offset: number) => {
        const { p1, p2 } = longLoopAt(offset, 30).position
        return [p1.x, p1.y, p2.x, p2.y]
      }
      const touching = ends(12)
      ends(11.999).forEach((v, i) => expect(touching[i]).toBeCloseTo(v, 2))
    })

    it("should scale the loop", () => {
      const g = calculateEdgeGeometry(loopInput({ scale: 2 }))

      expect(g.loop!.radius).toEqual([24, 24])
      expect(g.loop!.center.x).toBeCloseTo(-44)
    })

    it.each([
      ["circle", { type: "circle", radius: 16, strokeWidth: 4 }, 18],
      ["rectangle", { type: "rect", width: 60, height: 20, borderRadius: 0, strokeWidth: 4 }, 32],
    ])("should put the tip of a marker outside the stroke of a %s node", (_, nodeShape, reach) => {
      const marker: MarkerStyle = { ...arrow, units: "userSpaceOnUse", margin: 0 }
      const g = calculateEdgeGeometry(
        loopInput({
          sourceShape: nodeShape as ShapeStyle,
          targetShape: nodeShape as ShapeStyle,
          line: { normalWidth: 2, source: marker, target: marker },
        })
      )
      for (const end of ["p1", "p2"] as const) {
        const tip = markerAt(g, end, 5)(1)
        // The loop is on the left, where both reach as far.
        expect(nodeShape.type === "circle" ? distance(tip, node) : -tip.x).toBeCloseTo(reach)
      }
    })

    describe("on a rectangle node", () => {
      // Wider than the loop, which goes out of its left side.
      const rect = { type: "rect", width: 60, height: 20, borderRadius: 0, strokeWidth: 0 }
      const sideLoop = { ...selfLoop, offset: 8 }
      const rectInput = (overrides: Partial<EdgeGeometryInput> = {}) =>
        loopInput({
          sourceShape: rect as ShapeStyle,
          targetShape: rect as ShapeStyle,
          selfLoop: sideLoop,
          ...overrides,
        })
      const lineOf = (width: number, margin: number) => {
        const marker: MarkerStyle = { ...arrow, units: "userSpaceOnUse", width, margin }
        return { normalWidth: 2, source: marker, target: marker }
      }
      const outside = (shape: typeof rect, p: Position) =>
        distanceOutside(outlineOf(shape as AnyShapeStyle, node, 1), p)

      it.each([0, 10, 80, 90, 225, 270])(
        "should put the center of the loop at the offset from the outline at the angle %s",
        angle => {
          const wide = { ...rect, width: 200, strokeWidth: 4 }
          const centerOf = (pointInGroup: number) =>
            calculateEdgeGeometry(
              rectInput({
                sourceShape: wide as ShapeStyle,
                layoutPoint: { edge: loopEdge, pointInGroup, groupWidth: 8 },
                selfLoop: { ...selfLoop, angle },
              })
            ).loop!.center

          expect(outside(wide, centerOf(0))).toBeCloseTo(6)
          // Wider by 4 and as much farther, the second loop shares the point nearest the node.
          expect(outside(wide, centerOf(8))).toBeCloseTo(10)
          expect(distance(centerOf(8), centerOf(0))).toBeCloseTo(4)
        }
      )

      it("should start the arc at the outline of the node with a marker", () => {
        // Markers of no size, which only make the edge start at the outline.
        const g = calculateEdgeGeometry(rectInput({ line: lineOf(5, -5) }))
        const { p1, p2 } = g.position

        expect(p1.x).toBeCloseTo(-30)
        expect(p2.x).toBeCloseTo(-30)
        // The loop around x -38 with the radius 12 crosses x -30 at 8 from x -38.
        expect(p1.y).toBeCloseTo(Math.sqrt(12 ** 2 - 8 ** 2))
        expect(p2.y).toBeCloseTo(-Math.sqrt(12 ** 2 - 8 ** 2))
      })

      it.each([true, false])(
        "should put the tip of a marker on the outline of the node, clockwise %s",
        isClockwise => {
          const g = calculateEdgeGeometry(
            rectInput({ selfLoop: { ...sideLoop, isClockwise }, line: lineOf(5, 0) })
          )
          for (const end of ["p1", "p2"] as const) {
            const marker = markerAt(g, end, 5)
            expect(outside(rect, marker(1))).toBeCloseTo(0)
            for (let t = 0; t < 1; t += 0.05) {
              expect(outside(rect, marker(t))).toBeGreaterThan(-1e-9)
            }
          }
        }
      )

      it("should put a marker too long to reach the node past it touching its outline", () => {
        const g = calculateEdgeGeometry(rectInput({ line: lineOf(40, 0) }))
        const marker = markerAt(g, "p2", 40)
        const closest = Math.min(...[...Array(101)].map((_, i) => outside(rect, marker(i / 100))))

        expect(closest).toBeCloseTo(0, 2)
      })

      it("should put markers into a side the loop only touches, not along it", () => {
        // Upward, touching the top side at 0, -10.
        const touching = { ...selfLoop, angle: 0, offset: 12 }
        const g = calculateEdgeGeometry(rectInput({ selfLoop: touching, line: lineOf(8, 0) }))
        for (const end of ["p1", "p2"] as const) {
          const tip = markerAt(g, end, 8)(1)
          expect(tip.y).toBeCloseTo(-10)
          expect(Math.abs(tip.x)).toBeCloseTo(8)
        }
        expect(g.position.p1.x).toBeCloseTo(-g.position.p2.x)
        expect(g.position.p1.y).toBeLessThan(-10)
      })

      it("should draw a loop inside the node as one clear of it, even with a marker", () => {
        // To the right, reaching x 24 inside the node.
        const inside = { ...selfLoop, angle: 90, offset: -18 }
        const g = calculateEdgeGeometry(rectInput({ selfLoop: inside, line: lineOf(5, 0) }))
        const plain = calculateEdgeGeometry(rectInput({ selfLoop: inside }))

        expect(g.position).toEqual(plain.position)
      })

      it("should draw a loop around the center of the node as one clear of it", () => {
        const around = { ...selfLoop, radius: 20, offset: -30 }
        const g = calculateEdgeGeometry(rectInput({ selfLoop: around, line: lineOf(5, 0) }))
        const plain = calculateEdgeGeometry(rectInput({ selfLoop: around }))

        expect(g.position).toEqual(plain.position)
      })

      it("should start the arc on a rounded corner of the node", () => {
        const rounded = { ...rect, width: 40, height: 40, borderRadius: 16 }
        // Up and left, toward the corner.
        const g = calculateEdgeGeometry(
          rectInput({
            sourceShape: rounded as ShapeStyle,
            selfLoop: { ...selfLoop, angle: 315, offset: 0 },
            line: lineOf(5, -5),
          })
        )
        const corner = { x: -4, y: -4 }

        expect(distance(g.position.p1, corner)).toBeCloseTo(16)
        expect(distance(g.position.p2, corner)).toBeCloseTo(16)
        // Off the sides, which are straight up to 4 from the middle.
        for (const p of [g.position.p1, g.position.p2]) {
          expect(p.x).toBeLessThan(-4)
          expect(p.y).toBeLessThan(-4)
        }
      })

      it("should put the tips of markers on an elliptical corner of the node", () => {
        // SVG clamps the radii to 30 and 10.
        const rounded = { ...rect, borderRadius: 40 }
        const g = calculateEdgeGeometry(
          rectInput({
            sourceShape: rounded as ShapeStyle,
            selfLoop: { ...selfLoop, angle: 300, offset: 0 },
            line: lineOf(5, 0),
          })
        )
        for (const end of ["p1", "p2"] as const) {
          const tip = markerAt(g, end, 5)(1)
          expect(outside(rounded, tip)).toBeCloseTo(0)
          // On the ellipse around the center, which makes the whole node.
          expect((tip.x / 30) ** 2 + (tip.y / 10) ** 2).toBeCloseTo(1)
        }
      })

      it.each([0, 15, 45, 100, 200, 270, 330])(
        "should put the tips of markers on an elliptical outline the loop only touches at the angle %s",
        angle => {
          const rounded = { ...rect, borderRadius: 40 }
          const g = calculateEdgeGeometry(
            rectInput({
              sourceShape: rounded as ShapeStyle,
              selfLoop: { ...selfLoop, angle, offset: 12 },
              line: lineOf(5, 0),
            })
          )
          for (const end of ["p1", "p2"] as const) {
            expect(outside(rounded, markerAt(g, end, 5)(1))).toBeCloseTo(0)
          }
        }
      )

      it("should draw a loop on a square rounded to a circle as on the circle", () => {
        const square = { ...rect, width: 32, height: 32, borderRadius: 16 }
        const at = (shape: ShapeStyle) =>
          calculateEdgeGeometry(
            loopInput({
              sourceShape: shape,
              line: lineOf(5, 0),
              selfLoop: { ...selfLoop, angle: 30 },
            })
          )
        const g = at(square as ShapeStyle)
        const circle = at(shape)

        expect(g.position.p1.x).toBeCloseTo(circle.position.p1.x)
        expect(g.position.p1.y).toBeCloseTo(circle.position.p1.y)
        expect(g.position.p2.x).toBeCloseTo(circle.position.p2.x)
        expect(g.position.p2.y).toBeCloseTo(circle.position.p2.y)
      })
    })
  })
})

describe("edgeLengthOf and pointAlongEdge", () => {
  const position = { p1: { x: 0, y: 0 }, p2: { x: 30, y: 40 } }

  it("should measure a straight line", () => {
    expect(edgeLengthOf({ position })).toBe(50)
    expect(pointAlongEdge({ position }, 25)).toEqual({ x: 15, y: 20 })
  })

  it("should clamp the distance to the line", () => {
    expect(pointAlongEdge({ position }, -10)).toEqual({ x: 0, y: 0 })
    expect(pointAlongEdge({ position }, 80)).toEqual({ x: 30, y: 40 })
  })

  it("should measure a quarter of a circle clockwise on screen", () => {
    // From the right of the center to below it, which is clockwise when y points down.
    const center = new Vector2D(0, 0)
    const loop = {
      center,
      radius: [10, 10] as [number, number],
      isLargeArc: false,
      isClockwise: true,
    }
    const arc = { position: { p1: { x: 10, y: 0 }, p2: { x: 0, y: 10 } }, loop }

    expect(edgeLengthOf(arc)).toBeCloseTo((Math.PI * 10) / 2)
    const p = pointAlongEdge(arc, (Math.PI * 10) / 4)
    expect(p.x).toBeCloseTo(10 * Math.SQRT1_2)
    expect(p.y).toBeCloseTo(10 * Math.SQRT1_2)
  })

  it("should measure the other way around a circle counterclockwise", () => {
    const center = new Vector2D(0, 0)
    const loop = {
      center,
      radius: [10, 10] as [number, number],
      isLargeArc: true,
      isClockwise: false,
    }
    const arc = { position: { p1: { x: 10, y: 0 }, p2: { x: 0, y: 10 } }, loop }

    expect(edgeLengthOf(arc)).toBeCloseTo((Math.PI * 10 * 3) / 2)
    const p = pointAlongEdge(arc, (Math.PI * 10) / 2)
    expect(p.x).toBeCloseTo(0)
    expect(p.y).toBeCloseTo(-10)
  })

  it("should give the start of a loop of no radius", () => {
    const loop = {
      center: new Vector2D(5, 5),
      radius: [0, 0] as [number, number],
      isLargeArc: true,
      isClockwise: true,
    }
    const arc = { position: { p1: { x: 5, y: 5 }, p2: { x: 5, y: 5 } }, loop }

    expect(edgeLengthOf(arc)).toBe(0)
    expect(pointAlongEdge(arc, 0)).toEqual({ x: 5, y: 5 })
  })

  it("should give the start of a line of no length", () => {
    const point = { position: { p1: { x: 5, y: 5 }, p2: { x: 5, y: 5 } } }

    expect(edgeLengthOf(point)).toBe(0)
    expect(pointAlongEdge(point, 0)).toEqual({ x: 5, y: 5 })
  })

  it("should give the start of a curve of no length", () => {
    const curve = { control: [{ x: 5, y: 5 }] } as unknown as Curve
    const point = { position: { p1: { x: 5, y: 5 }, p2: { x: 5, y: 5 } }, curve }

    expect(edgeLengthOf(point)).toBe(0)
    expect(pointAlongEdge(point, 0)).toEqual({ x: 5, y: 5 })
  })

  it("should draw the small arc flag of a loop that is not large", () => {
    const loop = {
      center: new Vector2D(0, 0),
      radius: [10, 10] as [number, number],
      isLargeArc: false,
      isClockwise: true,
    }
    const arc = { position: { p1: { x: 10, y: 0 }, p2: { x: 0, y: 10 } }, loop }

    expect(edgePathOf(arc)).toBe("M 10 0 A 10 10 0 0 1 0 10")
  })

  it("should measure the same position again when drawn as a loop", () => {
    const loop = {
      center: new Vector2D(15, 20),
      radius: [25, 25] as [number, number],
      isLargeArc: true,
      isClockwise: true,
    }

    expect(edgeLengthOf({ position })).toBe(50)
    expect(edgeLengthOf({ position, loop })).toBeGreaterThan(50)
  })

  it("should find points along a curve whose speed falls to 0 at its start", () => {
    // With the control point on the start, a point moves along the line by the square of time.
    const p2 = { x: 60, y: 80 }
    const curve = { control: [{ x: 0, y: 0 }] } as unknown as Curve
    const edge = { position: { p1: { x: 0, y: 0 }, p2 }, curve }

    expect(edgeLengthOf(edge)).toBeCloseTo(100)
    for (const d of [0.01, 1, 25, 50, 99.99]) {
      const p = pointAlongEdge(edge, d)
      expect(p.x).toBeCloseTo((p2.x * d) / 100, 6)
      expect(p.y).toBeCloseTo((p2.y * d) / 100, 6)
    }
  })

  it("should find points along a curve whose speed falls to 0 in its middle", () => {
    // The curve goes out to x = 50 and back, and the search starts at the turn, half way along it.
    const curve = { control: [{ x: 100, y: 0 }] } as unknown as Curve
    const edge = { position: { p1: { x: 0, y: 0 }, p2: { x: 0, y: 0 } }, curve }

    const p = pointAlongEdge(edge, edgeLengthOf(edge) / 2)
    expect(p.x).toBeGreaterThan(45)
    expect(p.x).toBeLessThanOrEqual(50)
    expect(p.y).toBe(0)
  })

  it("should measure a curve as its path is drawn", () => {
    const g = calculateEdgeGeometry(
      input({ type: "curve", layoutPoint: { edge, pointInGroup: 0, groupWidth: 40 } })
    )
    const end = g.position.p2

    expect(edgePathOf(g)).toMatch(/^M 0 0 Q /)
    expect(edgeLengthOf(g)).toBeGreaterThan(100)
    const last = pointAlongEdge(g, edgeLengthOf(g))
    expect(last.x).toBeCloseTo(end.x)
    expect(last.y).toBeCloseTo(end.y)
    const middle = pointAlongEdge(g, edgeLengthOf(g) / 2)
    expect(middle.x).toBeCloseTo(50)
    expect(Math.abs(middle.y)).toBeCloseTo(20)
  })

  it("should measure an arc around a center off the origin", () => {
    const loop = {
      center: new Vector2D(100, 50),
      radius: [10, 10] as [number, number],
      isLargeArc: false,
      isClockwise: true,
    }
    // From the right of the center to 60 degrees clockwise from there.
    const p2 = { x: 100 + 10 * Math.cos(Math.PI / 3), y: 50 + 10 * Math.sin(Math.PI / 3) }
    const arc = { position: { p1: { x: 110, y: 50 }, p2 }, loop }

    expect(edgeLengthOf(arc)).toBeCloseTo((Math.PI * 10) / 3)
    const p = pointAlongEdge(arc, (Math.PI * 10) / 6)
    expect(p.x).toBeCloseTo(100 + 10 * Math.cos(Math.PI / 6))
    expect(p.y).toBeCloseTo(50 + 10 * Math.sin(Math.PI / 6))
  })

  it("should measure the same position again when drawn as a curve", () => {
    const g = calculateEdgeGeometry(
      input({ type: "curve", layoutPoint: { edge, pointInGroup: 0, groupWidth: 40 } })
    )

    expect(edgeLengthOf({ position: g.position })).toBe(100)
    expect(edgeLengthOf(g)).toBeGreaterThan(100)
  })
})
