//
//  KeeperHair.swift
//  Hunch
//
//  Wick's hair: the lighter inner flame on top of his head. A line-for-line
//  port of wick-web/src/game/wickhair.ts; keep the two in step.
//
//  It is animated the way effects animators draw fire, not as a shape that
//  sways. Four tongues each live through their own cycle (the two middle
//  ones are the tallest, so his "part" keeps jumping between them):
//
//    1. Grow. The tongue stretches up out of the crown, fast then easing.
//    2. Lick. A wave runs up the tongue from base to tip, so the tip lags
//       the base and the tongue bends in an S, never as one stiff piece.
//    3. Pinch off. At full height the top of the tongue snaps free as a
//       small wisp; the stem recoils down.
//    4. Rise and burn out. The wisp keeps rising, thins and vanishes.
//
//  Each tongue has its own cycle length, and every cycle picks a new height,
//  lean and place from a seeded random number, so the four never fall into
//  a pattern you can spot and the tallest tongue (where his "part" falls) is
//  always moving. Hotter moods run the cycles faster, taller and wilder.
//
//  The shapes are distance fields melted together (body, four stems, four
//  wisps) and the outline is traced where the field crosses zero, so tongues
//  can merge, split and break apart for real. Fill it with the even-odd rule.
//

import CoreGraphics
import SwiftUI

nonisolated enum KeeperHair {

    /// Calm to wild. Every mood burns like real fire; hotter is faster,
    /// taller, wilder. Even calm Wick burns briskly.
    struct Style: Equatable, Sendable {
        let speed: Double, reach: Double, bend: Double, wisp: Double
    }
    static let idle = Style(speed: 1.05, reach: 1.0, bend: 1.08, wisp: 1.0)
    static let freezing = Style(speed: 0.85, reach: 0.92, bend: 0.9, wisp: 0.9)
    static let cold = Style(speed: 0.95, reach: 0.96, bend: 1.0, wisp: 0.95)
    static let warm = Style(speed: 1.15, reach: 1.02, bend: 1.15, wisp: 1.04)
    static let hot = Style(speed: 1.45, reach: 1.08, bend: 1.4, wisp: 1.15)
    static let boiling = Style(speed: 1.9, reach: 1.15, bend: 1.7, wisp: 1.3)

    /// The four tongues: home column, base half width, cycle length (seconds
    /// at speed 1), cycle offset, seed, and short and tall lengths.
    struct TongueSpec: Sendable { let x, w, period, offset, seed, short, tall: Double }
    static let specs: [TongueSpec] = [
        TongueSpec(x: 45.5, w: 7.4, period: 1.93, offset: 0.0, seed: 11, short: 12, tall: 26),
        TongueSpec(x: 55, w: 8.6, period: 1.49, offset: 0.37, seed: 23, short: 17, tall: 35),
        TongueSpec(x: 65, w: 8.4, period: 1.71, offset: 0.62, seed: 31, short: 16, tall: 34),
        TongueSpec(x: 74.5, w: 7, period: 2.23, offset: 0.84, seed: 37, short: 11, tall: 24),
    ]

    /// The body the tongues grow out of: a circle sitting on Wick's feet.
    static let bodyX = 60.0, bodyY = 96.0, bodyR = 20.0
    /// Where every stem starts, at the top of the body.
    static let stemBaseY = 74.0
    /// Nothing rises above this line: it keeps the fire inside Wick's outline.
    static let ceilingY = 34.0
    /// The tallest a stem may get, leaving room above it for wisps to rise.
    static let maxLength = stemBaseY - ceilingY - 9
    /// How far a wisp rises before it is gone.
    static let wispRise = 14.0
    /// Melt widths: stems melt into the body softly, wisps only a little.
    static let meltStem = 8.0, meltWisp = 4.0
    /// The tracing grid, in viewBox units. Everything fits inside it.
    static let gridX0 = 28.0, gridY0 = 26.0, gridX1 = 92.0, gridY1 = 119.0, gridStep = 1.25

    /// A seeded random number in 0..1 (the same on web and iOS).
    static func random(_ n: Double, _ seed: Double) -> Double {
        let v = sin(n * 127.1 + seed * 311.7) * 43758.5453
        return v - floor(v)
    }

    private static func clamp01(_ v: Double) -> Double { max(0, min(1, v)) }
    private static func easeOut(_ v: Double) -> Double { 1 - (1 - v) * (1 - v) }
    private static func smooth(_ v: Double) -> Double { v * v * (3 - 2 * v) }

    /// Polynomial smooth minimum: melts two shapes together over `k` units.
    private static func smin(_ a: Double, _ b: Double, _ k: Double) -> Double {
        let h = max(k - abs(a - b), 0) / k
        return min(a, b) - h * h * k * 0.25
    }

    struct Tongue: Sendable {
        /// Stem: base column, length, half width, wave settings.
        var x, length, w, bend, wavePhase, lean: Double
        /// Wisp: centre, radius (0 when there is none).
        var wx, wy, wr: Double
    }

    /// Each tongue's state at time `t`. `flicker` (0..1) leans the whole crown.
    static func tongues(t: Double, style st: Style, flicker: Double = 0.5, reduceMotion: Bool = false) -> [Tongue] {
        let lean = (flicker - 0.5) * 7
        return specs.map { (g: TongueSpec) -> Tongue in
            if reduceMotion {
                return Tongue(x: g.x, length: (g.short + g.tall * st.reach) / 2, w: g.w, bend: 0, wavePhase: 0,
                              lean: 0, wx: 0, wy: 0, wr: 0)
            }
            let cyc = (t * st.speed) / g.period + g.offset
            let n = floor(cyc), s = cyc - n
            // This cycle's own height, cut point and column, picked at random.
            let tall = g.tall * st.reach * (0.78 + 0.4 * random(n, g.seed))
            let cut = 0.6 + 0.14 * random(n, g.seed + 1)
            func col(_ k: Double) -> Double { g.x + (random(k, g.seed + 2) - 0.5) * 5 }
            let x = col(n) + (col(n + 1) - col(n)) * smooth(s)
            // Grow, then snap back after the tip pinches off.
            var length: Double
            if s < cut { length = g.short + (tall - g.short) * easeOut(s / cut) }
            else { length = g.short + (tall - g.short) * (1 - smooth(clamp01((s - cut) / 0.14))) }
            // A small fast boil on top, so a held pose still lives.
            // It flickers harder the hotter he is.
            length *= 1 + st.speed * (0.03 * sin(2 * .pi * 7.3 * t + g.seed) + 0.022 * sin(2 * .pi * 11.9 * t + g.seed * 2))
            length = min(length, maxLength)
            let bend = (3 + 2 * random(n, g.seed + 3)) * st.bend
            let wavePhase = 2 * .pi * (t * st.speed * 1.25) + g.seed
            // The wisp: the tongue's top, a small flame 3.2 radii tall whose
            // point starts just under the stem's tip. It rises to the ceiling
            // at most, shrinking as it goes.
            var wx = 0.0, wy = 0.0, wr = 0.0
            if s >= cut {
                let u = (s - cut) / (1 - cut)
                let r0 = g.w * 0.5, tipY = stemBaseY - min(tall, maxLength)
                let born = tipY + r0 * 3.2 * 0.8
                let rise = max(0, min(wispRise * st.wisp, born - r0 * 3.2 - ceilingY))
                wr = r0 * pow(1 - u, 0.8)
                wx = x + centreOffset(0.86, bend, wavePhase, lean) + (random(n, g.seed + 4) - 0.5) * 4 * u
                wy = born - rise * easeOut(u)
            }
            return Tongue(x: x, length: length, w: g.w, bend: bend, wavePhase: wavePhase, lean: lean,
                          wx: wx, wy: wy, wr: wr)
        }
    }

    /// The stem's centre line: a wave travelling up from base to tip. q is 0
    /// at the base and 1 at the tip; the tip swings the most.
    private static func centreOffset(_ q: Double, _ bend: Double, _ wavePhase: Double, _ lean: Double) -> Double {
        bend * pow(q, 1.3) * sin(2 * .pi * 0.8 * q - wavePhase) + lean * q
    }

    /// Signed distance (negative inside) from a point to a tongue shape: a
    /// round foot at (bx, by), full sides tapering to a point `length` above
    /// it, its centre line bent by the travelling wave.
    private static func tongueDistance(_ px: Double, _ py: Double, _ bx: Double, _ by: Double, _ length: Double,
                                       _ w: Double, _ bend: Double, _ wavePhase: Double, _ lean: Double) -> Double {
        let q = (by - py) / length
        if q <= 0 { return hypot(px - bx, py - by) - w }
        if q >= 1 { return hypot(px - (bx + centreOffset(1, bend, wavePhase, lean)), py - (by - length)) }
        let r = w * pow(1 - q, 0.6)
        return (abs(px - (bx + centreOffset(q, bend, wavePhase, lean))) - r) * 0.9
    }

    /// The whole hair as one distance field.
    static func field(_ tongues: [Tongue], _ px: Double, _ py: Double) -> Double {
        var d = hypot(px - bodyX, py - bodyY) - bodyR
        for g in tongues {
            d = smin(d, tongueDistance(px, py, g.x, stemBaseY, g.length, g.w, g.bend, g.wavePhase, g.lean), meltStem)
        }
        for g in tongues where g.wr > 0.05 {
            d = smin(d, tongueDistance(px, py, g.wx, g.wy, g.wr * 3.2, g.wr, g.bend * 0.25, g.wavePhase, 0), meltWisp)
        }
        return d
    }

    /// Trace where the field crosses zero (marching squares) into closed loops.
    static func loops(t: Double, style: Style, flicker: Double = 0.5, reduceMotion: Bool = false) -> [[CGPoint]] {
        let ts = tongues(t: t, style: style, flicker: flicker, reduceMotion: reduceMotion)
        let cols = Int(((gridX1 - gridX0) / gridStep).rounded()), rows = Int(((gridY1 - gridY0) / gridStep).rounded())
        let stride = cols + 1
        var val = [Double](repeating: 0, count: stride * (rows + 1))
        for j in 0...rows {
            for i in 0...cols {
                val[j * stride + i] = field(ts, gridX0 + Double(i) * gridStep, gridY0 + Double(j) * gridStep)
            }
        }
        func at(_ i: Int, _ j: Int) -> Double { val[j * stride + i] }
        // Crossing points live on grid edges: horizontal edge (i,j)->(i+1,j)
        // has id 2*(j*stride+i), vertical edge (i,j)->(i,j+1) that plus one.
        var point: [Int: CGPoint] = [:]
        func edgePoint(_ i: Int, _ j: Int, _ horizontal: Bool) -> Int {
            let id = 2 * (j * stride + i) + (horizontal ? 0 : 1)
            if point[id] == nil {
                let a = at(i, j), b = horizontal ? at(i + 1, j) : at(i, j + 1)
                let f = a / (a - b)
                point[id] = horizontal
                    ? CGPoint(x: gridX0 + (Double(i) + f) * gridStep, y: gridY0 + Double(j) * gridStep)
                    : CGPoint(x: gridX0 + Double(i) * gridStep, y: gridY0 + (Double(j) + f) * gridStep)
            }
            return id
        }
        var next: [Int: Int] = [:]
        var order: [Int] = []
        func seg(_ from: Int, _ to: Int) { next[from] = to; order.append(from) }
        for j in 0..<rows {
            for i in 0..<cols {
                let a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1)
                let k = (a < 0 ? 1 : 0) | (b < 0 ? 2 : 0) | (c < 0 ? 4 : 0) | (d < 0 ? 8 : 0)
                if k == 0 || k == 15 { continue }
                func top() -> Int { edgePoint(i, j, true) }
                func right() -> Int { edgePoint(i + 1, j, false) }
                func bottom() -> Int { edgePoint(i, j + 1, true) }
                func left() -> Int { edgePoint(i, j, false) }
                // Every segment keeps the inside on the same side, so
                // neighbouring cells always join up and each loop closes.
                let centre = (a + b + c + d) / 4
                switch k {
                case 1: seg(top(), left())
                case 2: seg(right(), top())
                case 3: seg(right(), left())
                case 4: seg(bottom(), right())
                case 5:
                    if centre < 0 { seg(bottom(), left()); seg(top(), right()) }
                    else { seg(top(), left()); seg(bottom(), right()) }
                case 6: seg(bottom(), top())
                case 7: seg(bottom(), left())
                case 8: seg(left(), bottom())
                case 9: seg(top(), bottom())
                case 10:
                    if centre < 0 { seg(left(), top()); seg(right(), bottom()) }
                    else { seg(right(), top()); seg(left(), bottom()) }
                case 11: seg(right(), bottom())
                case 12: seg(left(), right())
                case 13: seg(top(), right())
                case 14: seg(left(), top())
                default: break
                }
            }
        }
        var result: [[CGPoint]] = []
        var used = Set<Int>()
        for start in order where !used.contains(start) {
            var loop: [CGPoint] = []
            var id: Int? = start
            while let cur = id, !used.contains(cur) {
                used.insert(cur)
                if let p = point[cur] { loop.append(p) }
                id = next[cur]
            }
            if loop.count >= 4 { result.append(loop) }
        }
        return result
    }

    /// The hair as a path in viewBox units: every loop smoothed into curves
    /// (Catmull-Rom). Fill it with the even-odd rule.
    static func path(t: Double, style: Style, flicker: Double = 0.5, reduceMotion: Bool = false) -> CGPath {
        let path = CGMutablePath()
        for p in loops(t: t, style: style, flicker: flicker, reduceMotion: reduceMotion) {
            let n = p.count
            path.move(to: p[0])
            for i in 0..<n {
                let p0 = p[(i - 1 + n) % n], p1 = p[i], p2 = p[(i + 1) % n], p3 = p[(i + 2) % n]
                path.addCurve(to: p2,
                              control1: CGPoint(x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6),
                              control2: CGPoint(x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6))
            }
            path.closeSubpath()
        }
        return path
    }
}

/// Wick's hair as a SwiftUI shape, in the same viewBox mapping as the flame.
/// Fill with `FillStyle(eoFill: true)`.
struct KeeperHairShape: Shape {
    var time: Double
    var style: KeeperHair.Style
    var flicker: Double = 0.5
    var reduceMotion: Bool = false

    func path(in rect: CGRect) -> Path {
        let s: CGFloat = rect.width / 120
        var transform = CGAffineTransform(translationX: rect.midX - 60 * s, y: rect.minY - 4 * s)
        transform = transform.scaledBy(x: s, y: s)
        let hair = KeeperHair.path(t: time, style: style, flicker: flicker, reduceMotion: reduceMotion)
        return Path(hair.copy(using: &transform) ?? hair)
    }
}
