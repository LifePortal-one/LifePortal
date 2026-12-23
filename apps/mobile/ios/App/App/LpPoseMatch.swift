import Foundation

/// LP-501: decides when the person stands as in their last photo and holds still, so the camera can
/// take the photo by itself. No camera and no Vision in here, only positions, so it can be read and
/// tested alone. `PoseMatch.kt` is the same thing for Android: change both together.
struct LpPosePoint {
    /// In heights of the camera picture on screen, from its top left.
    var x: Double
    var y: Double
}

enum LpPoseAdvice: Equatable {
    /// What to change, in words.
    case hint(String)
    /// Right place, right pose: seconds left of holding still.
    case hold(Double)
    case shoot
}

struct LpPoseMatcher {
    static let holdSeconds = 3.0

    private let guide: [String: LpPosePoint]
    /// "front", "back" or "side": which way "to your left" is.
    private let facing: String
    private var anchor: [String: LpPosePoint] = [:]
    private var since: Double?

    /// Nil when too little of the body shows in the last photo to match against.
    init?(guide: [String: LpPosePoint], facing: String) {
        guard guide.count >= 6, LpPoseMatcher.tall(guide.values) > 0.25 else { return nil }
        self.guide = guide
        self.facing = facing
    }

    private static func tall<S: Sequence>(_ points: S) -> Double where S.Element == LpPosePoint {
        let ys = points.map { $0.y }
        return (ys.max() ?? 0) - (ys.min() ?? 0)
    }

    // The sums are plain typed steps (LP-502): written as one long expression, Swift gives up on
    // working out their types and the release build fails.
    private static func middle(_ points: [LpPosePoint]) -> LpPosePoint {
        var sum = LpPosePoint(x: 0, y: 0)
        for point in points {
            sum.x += point.x
            sum.y += point.y
        }
        let count = Double(points.count)
        return LpPosePoint(x: sum.x / count, y: sum.y / count)
    }

    /// How far the points lie from their middle, as a root mean square.
    private static func spread(_ points: [LpPosePoint], around middle: LpPosePoint) -> Double {
        var sum = 0.0
        for point in points {
            let dx: Double = point.x - middle.x
            let dy: Double = point.y - middle.y
            sum += dx * dx + dy * dy
        }
        return (sum / Double(points.count)).squareRoot()
    }

    mutating func reset() { since = nil }

    /// One look at the live picture. `at` is any steady clock, in seconds.
    mutating func read(_ now: [String: LpPosePoint], at: Double) -> LpPoseAdvice {
        let names = guide.keys.filter { now[$0] != nil }.sorted()
        if names.count < 3 { return no("Stand where your last photo shows you") }
        if Double(names.count) < max(5, Double(guide.count) * 0.75) { return no("Make sure all of you shows") }
        // Where they stand and how far is read from the trunk and legs: arms in another place are
        // another pose, not another distance.
        let trunk = names.filter { !$0.hasSuffix("Wrist") && !$0.hasSuffix("Elbow") }
        guard trunk.count >= 3 else { return no("Make sure all of you shows") }
        let from: [LpPosePoint] = trunk.map { guide[$0]! }
        let to: [LpPosePoint] = trunk.map { now[$0]! }
        let length = LpPoseMatcher.tall(from)
        guard length > 0.15 else { return no("Make sure all of you shows") }
        let a = LpPoseMatcher.middle(from)
        let b = LpPoseMatcher.middle(to)
        let scale: Double = LpPoseMatcher.spread(to, around: b) / LpPoseMatcher.spread(from, around: a)
        // Once holding, a little more is forgiven, so it does not flicker at the edge.
        let slack = since == nil ? 1.0 : 1.4
        if scale > 1 + 0.07 * slack { return no("Step back a little") }
        if scale < 1 - 0.07 * slack { return no("Come a little closer") }
        let dx = (b.x - a.x) / length
        let dy = (b.y - a.y) / length
        if abs(dx) > 0.05 * slack { return no(sideways(dx)) }
        if abs(dy) > 0.05 * slack { return no(dy > 0 ? "Tilt the phone down a little" : "Tilt the phone up a little") }
        var worst = 0.0
        for name in names {
            let live = now[name]!
            let old = guide[name]!
            let offX: Double = (live.x - b.x) / scale - (old.x - a.x)
            let offY: Double = (live.y - b.y) / scale - (old.y - a.y)
            worst = max(worst, hypot(offX, offY))
        }
        if worst > length * 0.09 * slack { return no("Match the pose in your last photo") }

        var still = true
        var moved = 0.0
        for name in names {
            guard let before = anchor[name] else {
                still = false
                break
            }
            let live = now[name]!
            moved += hypot(live.x - before.x, live.y - before.y)
        }
        if moved / Double(names.count) >= length * 0.02 { still = false }
        guard let start = since, still else {
            since = at
            anchor = now
            return .hold(LpPoseMatcher.holdSeconds)
        }
        let left = LpPoseMatcher.holdSeconds - (at - start)
        if left > 0 { return .hold(left) }
        since = nil
        return .shoot
    }

    private mutating func no(_ hint: String) -> LpPoseAdvice {
        since = nil
        return .hint(hint)
    }

    /// `dx` above 0: too far to the right of the photo (never mirrored), which is the person's own
    /// left when they face the camera.
    private func sideways(_ dx: Double) -> String {
        switch facing {
        case "front": return dx > 0 ? "Move a little to your right" : "Move a little to your left"
        case "back": return dx > 0 ? "Move a little to your left" : "Move a little to your right"
        // Side on, left and right are forwards and backwards, and which is which is not known.
        default: return "Move over your last photo"
        }
    }
}
