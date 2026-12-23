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
        let from = trunk.map { guide[$0]! }
        let to = trunk.map { now[$0]! }
        let length = LpPoseMatcher.tall(from)
        guard length > 0.15 else { return no("Make sure all of you shows") }
        let count = Double(trunk.count)
        let a = LpPosePoint(x: from.map { $0.x }.reduce(0, +) / count, y: from.map { $0.y }.reduce(0, +) / count)
        let b = LpPosePoint(x: to.map { $0.x }.reduce(0, +) / count, y: to.map { $0.y }.reduce(0, +) / count)
        let size = { (points: [LpPosePoint], middle: LpPosePoint) -> Double in
            (points.map { pow($0.x - middle.x, 2) + pow($0.y - middle.y, 2) }.reduce(0, +) / count).squareRoot()
        }
        let scale = size(to, b) / size(from, a)
        // Once holding, a little more is forgiven, so it does not flicker at the edge.
        let slack = since == nil ? 1.0 : 1.4
        if scale > 1 + 0.07 * slack { return no("Step back a little") }
        if scale < 1 - 0.07 * slack { return no("Come a little closer") }
        let dx = (b.x - a.x) / length
        let dy = (b.y - a.y) / length
        if abs(dx) > 0.05 * slack { return no(sideways(dx)) }
        if abs(dy) > 0.05 * slack { return no(dy > 0 ? "Tilt the phone down a little" : "Tilt the phone up a little") }
        let worst = names.map { hypot((now[$0]!.x - b.x) / scale - (guide[$0]!.x - a.x), (now[$0]!.y - b.y) / scale - (guide[$0]!.y - a.y)) }.max() ?? 1
        if worst > length * 0.09 * slack { return no("Match the pose in your last photo") }

        let still = names.allSatisfy { anchor[$0] != nil } &&
            names.map { hypot(now[$0]!.x - anchor[$0]!.x, now[$0]!.y - anchor[$0]!.y) }.reduce(0, +) / Double(names.count) < length * 0.02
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
