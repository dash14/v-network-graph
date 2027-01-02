import { AnyShapeStyle } from "@/common/configs"
import { Position } from "@/common/types"
import * as PointUtils from "@/modules/calculation/point"
import { Vector2D } from "@/modules/vector2d"

/**
 * The outline of a node as a rectangle with rounded corners. A circle is one whose corners meet.
 * The corners are elliptical where SVG clamps the radii of a rectangle to its halves.
 */
export interface NodeOutline {
  center: Vector2D
  halfWidth: number
  halfHeight: number
  cornerRadiusX: number
  cornerRadiusY: number
}

// Allows for rounding where a crossing lies at the joint of a side and a corner.
const TOLERANCE = 1e-9

/**
 * Make the outline of a node, with the outer half of its stroke as for the other edges.
 * @param shape the shape of the node
 * @param position the position of the node
 * @param scale the scale factor
 * @returns the outline
 */
export function outlineOf(shape: AnyShapeStyle, position: Position, scale: number): NodeOutline {
  const center = Vector2D.fromObject(position)
  const stroke = (shape.strokeWidth / 2) * scale
  if (shape.type === "circle") {
    const r = shape.radius * scale + stroke
    return { center, halfWidth: r, halfHeight: r, cornerRadiusX: r, cornerRadiusY: r }
  }
  const halfWidth = (shape.width / 2) * scale + stroke
  const halfHeight = (shape.height / 2) * scale + stroke
  // The stroke rounds the outside of a corner only where the corner itself is rounded.
  const r = shape.borderRadius > 0 ? shape.borderRadius * scale + stroke : 0
  return {
    center,
    halfWidth,
    halfHeight,
    cornerRadiusX: Math.min(r, halfWidth),
    cornerRadiusY: Math.min(r, halfHeight),
  }
}

/**
 * Calculate how far a point is outside an outline, approximately around an elliptical corner.
 * @param outline the outline
 * @param p the point
 * @returns the distance, negative inside
 */
export function distanceOutside(outline: NodeOutline, p: Position): number {
  const { cornerRadiusX: rx, cornerRadiusY: ry } = outline
  const [qx, qy] = distancesFromInnerBox(outline, p)
  if (qx > 0 && qy > 0) {
    if (rx === ry) return Math.hypot(qx, qy) - rx
    // Zero on the outline.
    const k0 = Math.hypot(qx / rx, qy / ry)
    const k1 = Math.hypot(qx / rx ** 2, qy / ry ** 2)
    return (k0 * (k0 - 1)) / k1
  }
  return Math.max(qx - rx, qy - ry)
}

/**
 * Calculate the direction pointing out of an outline at a point on it.
 * @param outline the outline
 * @param p the point
 * @returns the unit vector
 */
export function outwardNormal(outline: NodeOutline, p: Position): Vector2D {
  const { cornerRadiusX: rx, cornerRadiusY: ry } = outline
  const [qx, qy] = distancesFromInnerBox(outline, p)
  const sx = p.x < outline.center.x ? -1 : 1
  const sy = p.y < outline.center.y ? -1 : 1
  if (qx > 0 && qy > 0) {
    // A sharp corner has no radii to divide by.
    const [kx, ky] = rx === ry ? [1, 1] : [rx ** 2, ry ** 2]
    return new Vector2D((sx * qx) / kx, (sy * qy) / ky).normalize()
  }
  return qx - rx >= qy - ry ? new Vector2D(sx, 0) : new Vector2D(0, sy)
}

/**
 * Calculate how far an outline reaches from its center in a direction.
 * @param outline the outline
 * @param n the unit vector of the direction
 * @returns the distance to the line touching the outline across the direction
 */
export function reachOf(outline: NodeOutline, n: Position): number {
  const { halfWidth, halfHeight, cornerRadiusX: rx, cornerRadiusY: ry } = outline
  return (
    Math.abs(n.x) * (halfWidth - rx) +
    Math.abs(n.y) * (halfHeight - ry) +
    Math.hypot(rx * n.x, ry * n.y)
  )
}

// Enough to narrow a quarter turn down to the precision of a number.
const SEARCH_STEPS = 100

/**
 * Find the point in a direction from the center of an outline at a distance outside the outline.
 * @param outline the outline
 * @param direction the unit vector of the direction
 * @param distance the distance from the point to the nearest point of the outline. A negative one
 * moves the point back from the outline along the direction.
 * @returns the point and the unit vector pointing out of the outline at the point nearest it
 */
export function pointOutside(
  outline: NodeOutline,
  direction: Position,
  distance: number
): { point: Vector2D; normal: Vector2D } {
  const gap = Math.max(distance, 0)
  const ux = Math.abs(direction.x)
  const uy = Math.abs(direction.y)
  // The distance to the line touching the outline, widened by the gap, across each normal. The first
  // line the direction meets is where the point lies.
  const distanceAt = (angle: number) => {
    const n = { x: Math.cos(angle), y: Math.sin(angle) }
    return (gap + reachOf(outline, n)) / (ux * n.x + uy * n.y)
  }
  // The distances have a single minimum.
  let lo = 0
  let hi = Math.PI / 2
  for (let i = 0; i < SEARCH_STEPS; i++) {
    const third = (hi - lo) / 3
    if (distanceAt(lo + third) <= distanceAt(hi - third)) hi -= third
    else lo += third
  }
  const angle = (lo + hi) / 2
  return {
    point: Vector2D.fromObject(direction)
      .multiplyScalar(distanceAt(angle) + Math.min(distance, 0))
      .add(outline.center),
    normal: new Vector2D(
      Math.cos(angle) * (direction.x < 0 ? -1 : 1),
      Math.sin(angle) * (direction.y < 0 ? -1 : 1)
    ),
  }
}

/**
 * Calculate where a circle crosses an outline.
 * @param outline the outline
 * @param center the center of the circle
 * @param radius the radius of the circle
 * @returns the crossings, in no order and possibly repeated
 */
export function crossingsOfCircle(
  outline: NodeOutline,
  center: Vector2D,
  radius: number
): Vector2D[] {
  const { center: o, halfWidth, halfHeight, cornerRadiusX: rx, cornerRadiusY: ry } = outline
  const ix = halfWidth - rx
  const iy = halfHeight - ry
  const tolerance = TOLERANCE * (halfWidth + halfHeight)
  const crossings: Vector2D[] = []

  for (const s of [-1, 1]) {
    // the sides on the left and right
    const x = o.x + s * halfWidth
    const h = Math.sqrt(radius ** 2 - (x - center.x) ** 2)
    for (const y of [center.y - h, center.y + h]) {
      // A circle short of the side gives NaN, which fails the comparison.
      if (Math.abs(y - o.y) <= iy + tolerance) crossings.push(new Vector2D(x, y))
    }
    // the sides on the top and bottom
    const y = o.y + s * halfHeight
    const w = Math.sqrt(radius ** 2 - (y - center.y) ** 2)
    for (const x of [center.x - w, center.x + w]) {
      if (Math.abs(x - o.x) <= ix + tolerance) crossings.push(new Vector2D(x, y))
    }
  }

  if (rx > 0 && ry > 0) {
    for (const [sx, sy] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      const corner = new Vector2D(o.x + sx * ix, o.y + sy * iy)
      const points =
        rx === ry
          ? (PointUtils.getIntersectionOfCircles(center, radius, corner, rx) ?? [])
          : crossingsOfQuarterEllipse(
              corner,
              rx,
              ry,
              Math.atan2(sy, sx) - Math.PI / 4,
              center,
              radius
            )
      for (const p of points) {
        if ((p.x - corner.x) * sx >= -tolerance && (p.y - corner.y) * sy >= -tolerance) {
          crossings.push(p)
        }
      }
    }
  }
  return crossings
}

function distancesFromInnerBox(outline: NodeOutline, p: Position): [number, number] {
  const { center, halfWidth, halfHeight, cornerRadiusX: rx, cornerRadiusY: ry } = outline
  return [Math.abs(p.x - center.x) - (halfWidth - rx), Math.abs(p.y - center.y) - (halfHeight - ry)]
}

// Steps to look for crossings along a quarter of an ellipse, fine enough to tell them apart.
const ELLIPSE_STEPS = 64

/**
 * Calculate where a circle crosses a quarter of an ellipse, by bisection between the points along
 * it on either side of the circle. A circle only touching it may be missed.
 */
function crossingsOfQuarterEllipse(
  ellipseCenter: Vector2D,
  rx: number,
  ry: number,
  from: number,
  center: Vector2D,
  radius: number
): Vector2D[] {
  const pointAt = (t: number) =>
    new Vector2D(ellipseCenter.x + rx * Math.cos(t), ellipseCenter.y + ry * Math.sin(t))
  const outside = (t: number) => pointAt(t).distanceSquared(center) - radius ** 2
  // Positive where the ellipse goes away from the center of the circle.
  const slope = (t: number) => {
    const p = pointAt(t).subtract(center)
    return p.y * ry * Math.cos(t) - p.x * rx * Math.sin(t)
  }
  const stops: number[] = []
  const step = Math.PI / 2 / ELLIPSE_STEPS
  for (let i = 0; i < ELLIPSE_STEPS; i++) {
    const t = from + i * step
    stops.push(t)
    // Also stop where the ellipse is nearest the circle, between two crossings close together.
    if (slope(t) * slope(t + step) < 0) stops.push(bisect(slope, t, t + step))
  }
  stops.push(from + Math.PI / 2)

  const crossings: Vector2D[] = []
  for (let i = 0; i + 1 < stops.length; i++) {
    const [lo, hi] = [stops[i], stops[i + 1]]
    const d = outside(lo)
    if (d === 0) crossings.push(pointAt(lo))
    else if (d * outside(hi) < 0) crossings.push(pointAt(bisect(outside, lo, hi)))
  }
  return crossings
}

/** Find where a function changes its sign between two values. */
function bisect(f: (t: number) => number, lo: number, hi: number): number {
  const sign = Math.sign(f(lo))
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2
    if (Math.sign(f(mid)) === sign) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}
