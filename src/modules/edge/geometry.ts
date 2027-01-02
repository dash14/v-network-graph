import { toRaw } from "vue"
import { EdgeKeepOrderType, EdgeType, SelfLoopEdgeStyle, ShapeStyle } from "@/common/configs"
import { LinePosition, Position } from "@/common/types"
import { Arc, Curve, EdgeLayoutPoint, Line } from "@/models/edge"
import * as v2d from "@/modules/calculation/2d"
import * as LineUtils from "@/modules/calculation/line"
import { VectorLine } from "@/modules/calculation/line"
import { quadraticCurveCommands } from "@/modules/calculation/path"
import { calculateEdgeShiftedPosition } from "@/modules/edge/group"
import * as NodeOutline from "@/modules/node/outline"
import { Vector2D } from "@/modules/vector2d"
import * as V2D from "@/modules/vector2d"
import { Point2D } from "@/modules/vector2d/core"

// -----------------------------------------------------------------------
// Type definitions
// -----------------------------------------------------------------------

export interface EdgeGeometryInput {
  source: Position
  target: Position
  sourceShape: ShapeStyle
  targetShape: ShapeStyle
  layoutPoint: EdgeLayoutPoint | undefined
  summarized: boolean
  line: Pick<Line, "normalWidth" | "source" | "target">
  type: EdgeType
  margin: number | null
  keepOrder: EdgeKeepOrderType
  /** The style of a self-loop, or undefined for an edge between two nodes. */
  selfLoop: SelfLoopEdgeStyle | undefined
  scale: number
}

export interface EdgeGeometry {
  origin: LinePosition // line segment between center of nodes
  labelPosition: LinePosition // line segment between the outermost of the nodes for labels
  position: LinePosition // line segments to be displayed with margins applied
  curve: Curve | undefined
  loop: Arc | undefined
}

// -----------------------------------------------------------------------
// Exported functions
// -----------------------------------------------------------------------

/**
 * Calculate where an edge is drawn.
 * @param input the positions, shapes and styles that the edge depends on
 * @returns the geometry of the edge
 */
export function calculateEdgeGeometry(input: EdgeGeometryInput): EdgeGeometry {
  const { source, target, sourceShape, targetShape, layoutPoint, summarized, line: l } = input
  const s = input.scale

  // calculate the line segment between center of nodes
  const shiftedPosition = calculateEdgeShiftedPosition(
    layoutPoint,
    summarized,
    source,
    target,
    s,
    input.keepOrder
  )

  const [sourceShapeMargin, targetShapeMargin] = v2d.calculateDistancesFromCenterOfNodeToEndOfNode(
    source,
    target,
    sourceShape,
    targetShape
  )

  // calculate the line segment between the outermost of the nodes
  const labelPosition = LineUtils.applyMargin(
    shiftedPosition,
    sourceShapeMargin * s,
    targetShapeMargin * s
  )

  // calculate margins
  let sourceMargin = 0
  let targetMargin = 0
  if (l.source.type !== "none") {
    const marker = l.source
    sourceMargin = marker.margin + marker.width
    if (marker.units === "strokeWidth") {
      sourceMargin *= l.normalWidth
    }
  }
  if (l.target.type !== "none") {
    const marker = l.target
    targetMargin = marker.margin + marker.width
    if (marker.units === "strokeWidth") {
      targetMargin *= l.normalWidth
    }
  }

  if (input.margin) {
    sourceMargin += input.margin
    targetMargin += input.margin
  }

  const isStartEdgeOfNode = !!input.margin || l.source.type !== "none" || l.target.type !== "none"

  // calculate self-loop edge
  if (input.selfLoop) {
    const [position, loop] = calculateArcGeometry(
      source,
      sourceShape,
      input.selfLoop,
      isStartEdgeOfNode,
      sourceMargin,
      targetMargin,
      // A summarized loop is drawn where a single one is.
      summarized ? 0 : (layoutPoint?.pointInGroup ?? 0),
      s
    )
    const origin = LineUtils.toLinePosition(source, target)
    return { origin, labelPosition, position, curve: undefined, loop }
  }

  // the margins along a straight line
  const straightMargins: [number, number] = isStartEdgeOfNode
    ? [(sourceMargin + sourceShapeMargin) * s, (targetMargin + targetShapeMargin) * s]
    : [0, 0]

  // calculate the line segments to be displayed with margins applied
  // Nodes at the same position give a curve no direction to bend from, so the edge is drawn straight.
  const isSamePosition = source.x === target.x && source.y === target.y
  if (input.type === "straight" || summarized || isSamePosition) {
    const origin = shiftedPosition
    const position = applyMargins(origin, straightMargins)
    return { origin, labelPosition, position, curve: undefined, loop: undefined }
  }

  // curve
  const origin = LineUtils.toLinePosition(source, target)

  const shift = layoutPoint // undefined after node deletion
    ? layoutPoint.groupWidth / 2 - layoutPoint.pointInGroup
    : 0
  if (shift === 0) {
    // The line connecting the centers of the nodes is regarded as a straight line.
    const position = applyMargins(origin, straightMargins)
    return { origin, labelPosition, position, curve: undefined, loop: undefined }
  }

  const ends: [CurveEnd, CurveEnd] | undefined = isStartEdgeOfNode
    ? [
        { outline: NodeOutline.outlineOf(sourceShape, source, s), margin: sourceMargin * s },
        { outline: NodeOutline.outlineOf(targetShape, target, s), margin: targetMargin * s },
      ]
    : undefined
  const [position, curve] = calculateCurveGeometry(origin, shiftedPosition, ends)
  return { origin, labelPosition, position, curve, loop: undefined }
}

interface DrawnEdge {
  position: LinePosition
  curve?: Curve
  loop?: Arc
}

/**
 * Make the path commands that draw an edge.
 * @param edge the geometry of the edge
 * @returns the value of the `d` attribute
 */
export function edgePathOf(edge: DrawnEdge): string {
  const p = edge.position
  if (edge.loop) {
    const { radius, isLargeArc, isClockwise } = edge.loop
    const [rx, ry] = radius
    const f1 = isLargeArc ? 1 : 0
    const f2 = isClockwise ? 1 : 0
    return `M ${p.p1.x} ${p.p1.y} A ${rx} ${ry} 0 ${f1} ${f2} ${p.p2.x} ${p.p2.y}`
  } else if (edge.curve) {
    const points = [...edge.curve.control, { x: p.p2.x, y: p.p2.y }]
    return [`M ${p.p1.x} ${p.p1.y}`, ...quadraticCurveCommands(points)].join(" ")
  } else {
    return `M ${p.p1.x} ${p.p1.y} L ${p.p2.x} ${p.p2.y}`
  }
}

/**
 * Calculate the point of a loop farthest from its node.
 * @param loop the loop
 * @param node the position of the node
 * @returns the point
 */
export function loopApexOf(loop: Arc, node: Position): Position {
  const { center, radius } = loop
  return center.clone().subtract(node).normalize().multiplyScalar(radius[0]).add(center)
}

/**
 * Calculate the length of the drawn line of an edge.
 * @param edge the geometry of the edge
 * @returns the length
 */
export function edgeLengthOf(edge: DrawnEdge): number {
  return segmentsOf(edge).reduce((sum, s) => sum + s.length, 0)
}

/**
 * Calculate the point at a distance along the drawn line of an edge, as
 * `SVGGeometryElement.getPointAtLength()` does for a finite distance.
 * @param edge the geometry of the edge
 * @param distance the distance from the start, clamped to the line even when infinite
 * @returns the point
 */
export function pointAlongEdge(edge: DrawnEdge, distance: number): Position {
  const segments = segmentsOf(edge)
  let rest = Math.max(distance, 0)
  for (const segment of segments) {
    if (rest <= segment.length) return segment.pointAt(rest)
    rest -= segment.length
  }
  const { p2 } = edge.position
  return { x: p2.x, y: p2.y }
}

// -----------------------------------------------------------------------
// Private functions
// -----------------------------------------------------------------------

interface Segment {
  length: number
  pointAt: (distance: number) => Position
}

interface MeasuredEdge {
  curve: Curve | undefined
  loop: Arc | undefined
  segments: Segment[]
}

// Each placement makes a new position, so the segments are kept for as long as it is drawn.
const segmentCache = new WeakMap<LinePosition, MeasuredEdge>()

function segmentsOf(edge: DrawnEdge): Segment[] {
  const key = toRaw(edge.position)
  const curve = toRaw(edge.curve)
  const loop = toRaw(edge.loop)
  const measured = segmentCache.get(key)
  // The same position may be drawn with another curve or loop.
  if (measured && measured.curve === curve && measured.loop === loop) return measured.segments
  const segments = measureSegments(edge)
  segmentCache.set(key, { curve, loop, segments })
  return segments
}

function measureSegments(edge: DrawnEdge): Segment[] {
  const { p1, p2 } = edge.position
  if (edge.loop) {
    return [arcSegment(p1, p2, edge.loop)]
  } else if (edge.curve) {
    const points = [p1, ...edge.curve.control, p2]
    const segments: Segment[] = []
    for (let i = 0; i + 2 < points.length; i += 2) {
      segments.push(quadraticSegment(points[i], points[i + 1], points[i + 2]))
    }
    return segments
  } else {
    return [lineSegment(p1, p2)]
  }
}

function lineSegment(p1: Position, p2: Position): Segment {
  const length = Math.hypot(p2.x - p1.x, p2.y - p1.y)
  return {
    length,
    pointAt: d => {
      const t = length === 0 ? 0 : d / length
      return { x: p1.x + (p2.x - p1.x) * t, y: p1.y + (p2.y - p1.y) * t }
    },
  }
}

function arcSegment(p1: Position, p2: Position, arc: Arc): Segment {
  const { center } = arc
  const radius = arc.radius[0]
  const start = Math.atan2(p1.y - center.y, p1.x - center.x)
  const end = Math.atan2(p2.y - center.y, p2.x - center.x)
  // A clockwise arc on screen, where y points down, goes toward larger angles.
  const turn = 2 * Math.PI
  const sweep = arc.isClockwise
    ? (((end - start) % turn) + turn) % turn
    : -((((start - end) % turn) + turn) % turn)
  return {
    length: Math.abs(sweep) * radius,
    pointAt: d => {
      if (radius === 0) return { x: p1.x, y: p1.y }
      const angle = start + Math.sign(sweep) * (d / radius)
      return { x: center.x + radius * Math.cos(angle), y: center.y + radius * Math.sin(angle) }
    },
  }
}

// Gauss-Legendre nodes and weights on [-1, 1], exact enough for the speed of a quadratic curve.
const GAUSS_POINTS = [
  [-0.9324695142031521, 0.1713244923791704],
  [-0.6612093864662645, 0.3607615730481386],
  [-0.2386191860831969, 0.467913934572691],
  [0.2386191860831969, 0.467913934572691],
  [0.6612093864662645, 0.3607615730481386],
  [0.9324695142031521, 0.1713244923791704],
]

function quadraticSegment(p0: Position, c: Position, p2: Position): Segment {
  const pointAtT = (t: number) => {
    const u = 1 - t
    return {
      x: u * u * p0.x + 2 * u * t * c.x + t * t * p2.x,
      y: u * u * p0.y + 2 * u * t * c.y + t * t * p2.y,
    }
  }
  const speed = (t: number) => {
    const dx = 2 * ((1 - t) * (c.x - p0.x) + t * (p2.x - c.x))
    const dy = 2 * ((1 - t) * (c.y - p0.y) + t * (p2.y - c.y))
    return Math.hypot(dx, dy)
  }
  const lengthTo = (t: number) =>
    (GAUSS_POINTS.reduce((sum, [x, w]) => sum + w * speed((t * (x + 1)) / 2), 0) * t) / 2
  const length = lengthTo(1)
  return {
    length,
    pointAt: d => {
      if (length === 0) return pointAtT(0)
      // Newton's method from where the point would be at an even speed, halving the bracket
      // instead whenever a step would leave it, so that it always converges.
      let lo = 0
      let hi = 1
      let t = d / length
      for (let i = 0; i < 40; i++) {
        const error = lengthTo(t) - d
        if (Math.abs(error) < 1e-9) break
        if (error < 0) lo = t
        else hi = t
        const v = speed(t)
        const next = v > 0 ? t - error / v : NaN
        t = next > lo && next < hi ? next : (lo + hi) / 2
      }
      return pointAtT(t)
    },
  }
}

function applyMargins(line: LinePosition, [source, target]: [number, number]): LinePosition {
  return source === 0 && target === 0 ? line : LineUtils.applyMargin(line, source, target)
}

/** The node at an end of a curve, and the margin from its outline, the marker included. */
interface CurveEnd {
  outline: NodeOutline.NodeOutline
  margin: number
}

/**
 * Calculate the curve of an edge.
 * @param originPosition the line between the centers of the nodes
 * @param shiftedPosition the line shifted to the top of the curve
 * @param ends the ends to keep out of the nodes, or undefined to draw between their centers
 * @returns the ends of the curve, and the curve unless the margins leave none of it
 */
function calculateCurveGeometry(
  originPosition: LinePosition,
  shiftedPosition: LinePosition,
  ends: [CurveEnd, CurveEnd] | undefined
): [LinePosition, Curve | undefined] {
  // The curve is assumed to be part of a perfect circle and is drawn
  // as a Bezier curve.

  const origin = VectorLine.fromLinePosition(originPosition)
  const shifted = VectorLine.fromLinePosition(shiftedPosition)
  const shiftedCenter = LineUtils.getCenterOfLinePosition(shiftedPosition)

  // Calculate the center and radius of the circle of the curve.
  const [center, radius] = v2d.calculateCircleCenterAndRadiusBy3Points(
    origin.source,
    origin.target,
    shiftedCenter
  )

  let position: LinePosition

  // Apply margin to the line.
  const centerToTop = VectorLine.fromVectors(center, shiftedCenter)

  // Direction of rotation from source to center:
  const theta0 = v2d.calculateRelativeAngleRadian(
    VectorLine.fromVectors(center, origin.source),
    centerToTop
  )

  if (!ends) {
    position = originPosition
  } else {
    // The direction to move the source in, the target goes the other way.
    const turn = theta0 > 0 ? -1 : 1
    const sourceMove = angleToCurveEnd(ends[0], center, radius, turn)
    const targetMove = angleToCurveEnd(ends[1], center, radius, -turn)

    // If the margins leave none of the arc, allowing for rounding, a short line is shown at the
    // center. The top is the middle of the arc, so the arc spans twice the angle up to it.
    if (sourceMove + targetMove >= 2 * Math.abs(theta0) * (1 - 1e-9)) {
      const c = shiftedCenter.clone().add(shifted.v.normalize().multiplyScalar(0.5))
      position = LineUtils.toLinePosition(shiftedCenter, c)
      return [position, undefined]
    }

    position = LineUtils.toLinePosition(
      v2d.moveOnCircumference(origin.source, center, sourceMove * turn),
      v2d.moveOnCircumference(origin.target, center, -targetMove * turn)
    )
  }

  // Calculate the control/via points of a Bezier curve.
  const [p1, p2] = LineUtils.toVectorsFromLinePosition(position)
  const control = v2d
    .calculateBezierCurveControlPoint(p1, center, p2, theta0)
    .map(p => p.toObject())

  const curve = {
    center: shiftedCenter,
    theta: theta0,
    circle: { center, radius },
    control,
  }
  return [position, curve]
}

// A node is taken as a point below this half size, where rounding would hide its crossings.
const POINT_SIZE = 0.1
// How far behind the center of a thin node rounding may put a crossing that lies at the center.
const CROSSING_SLACK = 0.01

/**
 * Calculate how far along its circle a curve starts from the center of the node at its end.
 * @param end the node and the margin
 * @param center the center of the circle
 * @param radius the radius of the circle
 * @param turn the direction of the curve from the node, 1 or -1
 * @returns the angle, infinite if the circle does not go out of the node
 */
function angleToCurveEnd(end: CurveEnd, center: Vector2D, radius: number, turn: number): number {
  const { outline, margin } = end
  const angleFrom = (a: Position, b: Position) => {
    const [v1, v2] = [V2D.subtract(a, center), V2D.subtract(b, center)]
    return Math.atan2(V2D.cross(v1, v2), V2D.dot(v1, v2)) * turn
  }
  // The circle goes through the center of the node, so it first crosses the outline to go out.
  let exit = Infinity
  let exitPoint: Vector2D | undefined
  if (Math.max(outline.halfWidth, outline.halfHeight) < POINT_SIZE) {
    exit = 0
    exitPoint = outline.center
  } else {
    const slack = CROSSING_SLACK / radius
    for (const p of NodeOutline.crossingsOfCircle(outline, center, radius)) {
      const angle = ((angleFrom(outline.center, p) + slack + TURN) % TURN) - slack
      if (angle < exit) {
        exit = angle
        exitPoint = p
      }
    }
  }
  if (!exitPoint) return Infinity
  // A marker passing a small node has its tip beside the center of the node.
  const beside = Math.asin(Math.min(Math.max(margin / radius, 0), 1))
  const moved = shortenArcEnd(exitPoint, center, radius, outline, margin, turn, beside)
  return exit + angleFrom(exitPoint, moved)
}

function calculateArcGeometry(
  nodePos: Position,
  nodeShape: ShapeStyle,
  selfLoopStyle: SelfLoopEdgeStyle,
  isStartEdgeOfNode: boolean,
  sourceMargin: number,
  targetMargin: number,
  pointInGroup: number,
  scale: number
): [LinePosition, Arc] {
  const s = scale

  // calculate the center position of the Arc
  const outline = NodeOutline.outlineOf(nodeShape, nodePos, s)
  const widening = pointInGroup / 2
  const radius = (selfLoopStyle.radius + widening) * s
  const rad = (selfLoopStyle.angle - 90) * (Math.PI / 180)
  const { point, normal } = NodeOutline.pointOutside(
    outline,
    { x: Math.cos(rad), y: Math.sin(rad) },
    selfLoopStyle.offset * s
  )
  // A wider loop in a group is moved away as much, so that all share the point nearest the node.
  const center = normal.multiplyScalar(widening * s).add(point)

  const isClockwise = selfLoopStyle.isClockwise

  let p1: Point2D | undefined, p2: Point2D | undefined
  if (isStartEdgeOfNode) {
    const ends = loopEndsOnOutline(center, radius, outline)
    if (ends) {
      ;[p1, p2] = ends
      let turn = 1
      if (!isClockwise) {
        ;[p1, p2] = [p2, p1]
        turn = -1
      }
      p1 = shortenArcEnd(p1, center, radius, outline, sourceMargin * s, turn)
      p2 = shortenArcEnd(p2, center, radius, outline, targetMargin * s, -turn)
    }
  }
  if (p1 === undefined || p2 === undefined) {
    const radiusLine = Vector2D.fromObject(nodePos)
      .subtract(center)
      .normalize()
      .multiplyScalar(radius)
    let rad = 1 * (Math.PI / 180)
    if (!isClockwise) rad *= -1
    p1 = center.clone().add(V2D.rotate(radiusLine, rad))
    p2 = center.clone().add(V2D.rotate(radiusLine, -rad))
  }
  const a1 = Vector2D.fromObject(p1).subtract(center).angleDegree()
  const a2 = Vector2D.fromObject(p2).subtract(center).angleDegree()
  const angle = (a2 + 360 - a1) % 360

  const isLargeArc = angle >= 180 ? true : false
  return [
    { p1, p2 },
    {
      center,
      radius: [radius, radius],
      isLargeArc: isClockwise ? isLargeArc : !isLargeArc,
      isClockwise,
    },
  ]
}

const TURN = 2 * Math.PI

/**
 * Find where a loop leaves its node and where it comes back, the nearest crossings on either side
 * of the point of the loop farthest from the node.
 * @param center the center of the loop
 * @param radius the radius of the loop
 * @param outline the outline of the node
 * @returns the crossing before that point and the one after it, clockwise on screen, or undefined
 * if the loop does not go out of the node and back
 */
function loopEndsOnOutline(
  center: Vector2D,
  radius: number,
  outline: NodeOutline.NodeOutline
): [Vector2D, Vector2D] | undefined {
  const away = center.clone().subtract(outline.center)
  // A loop around the center of the node has no side away from it.
  if (away.x === 0 && away.y === 0) return undefined
  const apex = away.clone().normalize().multiplyScalar(radius).add(center)
  if (NodeOutline.distanceOutside(outline, apex) <= 0) return undefined
  const apexAngle = away.angle()
  let before: [number, Vector2D] | undefined
  let after: [number, Vector2D] | undefined
  // Slightly larger, so that rounding does not miss a loop touching the node.
  const reach = radius * (1 + 1e-9)
  for (const p of NodeOutline.crossingsOfCircle(outline, center, reach)) {
    // the angle from the apex, in [0, 2 PI)
    const angle = (((p.clone().subtract(center).angle() - apexAngle) % TURN) + TURN) % TURN
    if (!after || angle < after[0]) after = [angle, p]
    if (!before || angle > before[0]) before = [angle, p]
  }
  return before && after ? [before[1], after[1]] : undefined
}

/**
 * Move an end of an arc back from the node by its margin, the marker there included. The marker
 * goes on straight from the end along the arc, so the end is where a line of that length first
 * reaches the outline of the node.
 * @param end the end of the arc on the outline of the node
 * @param center the center of the arc
 * @param radius the radius of the arc
 * @param outline the outline of the node
 * @param length the margin of the end
 * @param turn the direction to move the end in, 1 or -1
 * @param least the least angle from the node to the end if the marker does not reach the node
 * @returns the moved end
 */
function shortenArcEnd(
  end: Point2D,
  center: Vector2D,
  radius: number,
  outline: NodeOutline.NodeOutline,
  length: number,
  turn: number,
  least = 0
): Point2D {
  if (length === 0) return end
  // A negative margin takes the end into the node along the arc.
  if (length < 0) return v2d.moveOnCircumference(end, center, (length / radius) * turn)
  // A tip that far along the arc is this far from its center.
  const tips = NodeOutline.crossingsOfCircle(outline, center, Math.hypot(radius, length))
  const ahead = Math.atan2(length, radius) * turn
  const endBefore = (tip: Vector2D) =>
    tip.clone().subtract(center).normalize().multiplyScalar(radius).rotate(ahead).add(center)
  // The tip where the marker goes into the node, not where it comes out after passing through.
  // The node is convex, so the marker is clear of it up to that tip.
  // A marker only grazing the outline, as along a side the loop touches, does not count.
  const tip = tips
    .sort((a, b) => a.distance(end) - b.distance(end))
    .find(
      tip =>
        tip.clone().subtract(endBefore(tip)).dot(NodeOutline.outwardNormal(outline, tip)) <
        -1e-9 * length
    )
  if (tip) return endBefore(tip)

  // Too long to reach the node, the end goes no farther than where its tangent touches the outline.
  const toNode = outline.center.clone().subtract(center)
  const distance = toNode.length()
  toNode.normalize()
  // How far the node reaches past the tangent at an angle from the direction of the node, negative
  // once clear.
  const overlap = (angle: number) => {
    const n = toNode.clone().rotate(angle * turn)
    return distance * Math.cos(angle) + NodeOutline.reachOf(outline, n) - radius
  }
  const toEnd = V2D.subtract(end, center)
  const start = Math.atan2(toNode.cross(toEnd), toNode.dot(toEnd)) * turn
  // Step to the first angle where it is clear, then narrow it down.
  let lo = start
  let hi = Math.PI
  const steps = 32
  for (let i = 1; i <= steps; i++) {
    const angle = start + ((Math.PI - start) * i) / steps
    if (overlap(angle) <= 0) {
      hi = angle
      break
    }
    lo = angle
  }
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2
    if (overlap(mid) <= 0) hi = mid
    else lo = mid
  }
  return toNode
    .multiplyScalar(radius)
    .rotate(Math.max(hi, least) * turn)
    .add(center)
}
