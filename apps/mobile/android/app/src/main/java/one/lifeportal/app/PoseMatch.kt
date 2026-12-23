package one.lifeportal.app

import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.sqrt

/** In heights of the camera picture on screen, from its top left. */
data class PosePoint(val x: Double, val y: Double)

sealed interface PoseAdvice {
    /** What to change, in words. */
    data class Hint(val text: String) : PoseAdvice
    /** Right place, right pose: seconds left of holding still. */
    data class Hold(val left: Double) : PoseAdvice
    object Shoot : PoseAdvice
}

/**
 * LP-501: decides when the person stands as in their last photo and holds still, so the camera can
 * take the photo by itself. No camera and no ML Kit in here, only positions, so it can be read and
 * tested alone. `LpPoseMatch.swift` is the same thing for iPhone: change both together.
 */
class PoseMatcher private constructor(
    private val guide: Map<String, PosePoint>,
    /** "front", "back" or "side": which way "to your left" is. */
    private val facing: String,
) {
    companion object {
        const val HOLD_SECONDS = 3.0

        /** Null when too little of the body shows in the last photo to match against. */
        fun of(guide: Map<String, PosePoint>, facing: String): PoseMatcher? =
            if (guide.size >= 6 && tall(guide.values) > 0.25) PoseMatcher(guide, facing) else null

        private fun tall(points: Collection<PosePoint>) = points.maxOf { it.y } - points.minOf { it.y }
    }

    private var anchor: Map<String, PosePoint> = emptyMap()
    private var since: Double? = null

    fun reset() {
        since = null
    }

    /** One look at the live picture. `at` is any steady clock, in seconds. */
    fun read(now: Map<String, PosePoint>, at: Double): PoseAdvice {
        val names = guide.keys.filter { it in now }
        if (names.size < 3) return no("Stand where your last photo shows you")
        if (names.size < max(5.0, guide.size * 0.75)) return no("Make sure all of you shows")
        // Where they stand and how far is read from the trunk and legs: arms in another place are
        // another pose, not another distance.
        val trunk = names.filter { !it.endsWith("Wrist") && !it.endsWith("Elbow") }
        if (trunk.size < 3) return no("Make sure all of you shows")
        val from = trunk.map { guide.getValue(it) }
        val to = trunk.map { now.getValue(it) }
        val length = tall(from)
        if (length <= 0.15) return no("Make sure all of you shows")
        val a = PosePoint(from.sumOf { it.x } / trunk.size, from.sumOf { it.y } / trunk.size)
        val b = PosePoint(to.sumOf { it.x } / trunk.size, to.sumOf { it.y } / trunk.size)
        fun size(points: List<PosePoint>, middle: PosePoint) =
            sqrt(points.sumOf { (it.x - middle.x) * (it.x - middle.x) + (it.y - middle.y) * (it.y - middle.y) } / trunk.size)
        val scale = size(to, b) / size(from, a)
        // Once holding, a little more is forgiven, so it does not flicker at the edge.
        val slack = if (since == null) 1.0 else 1.4
        if (scale > 1 + 0.07 * slack) return no("Step back a little")
        if (scale < 1 - 0.07 * slack) return no("Come a little closer")
        val dx = (b.x - a.x) / length
        val dy = (b.y - a.y) / length
        if (abs(dx) > 0.05 * slack) return no(sideways(dx))
        if (abs(dy) > 0.05 * slack) return no(if (dy > 0) "Tilt the phone down a little" else "Tilt the phone up a little")
        val worst = names.maxOf {
            val (g, p) = guide.getValue(it) to now.getValue(it)
            hypot((p.x - b.x) / scale - (g.x - a.x), (p.y - b.y) / scale - (g.y - a.y))
        }
        if (worst > length * 0.09 * slack) return no("Match the pose in your last photo")

        val still = names.all { it in anchor } &&
            names.sumOf { hypot(now.getValue(it).x - anchor.getValue(it).x, now.getValue(it).y - anchor.getValue(it).y) } / names.size < length * 0.02
        val start = since
        if (start == null || !still) {
            since = at
            anchor = now
            return PoseAdvice.Hold(HOLD_SECONDS)
        }
        val left = HOLD_SECONDS - (at - start)
        if (left > 0) return PoseAdvice.Hold(left)
        since = null
        return PoseAdvice.Shoot
    }

    private fun no(hint: String): PoseAdvice {
        since = null
        return PoseAdvice.Hint(hint)
    }

    /**
     * `dx` above 0: too far to the right of the photo (never mirrored), which is the person's own
     * left when they face the camera.
     */
    private fun sideways(dx: Double) = when (facing) {
        "front" -> if (dx > 0) "Move a little to your right" else "Move a little to your left"
        "back" -> if (dx > 0) "Move a little to your left" else "Move a little to your right"
        // Side on, left and right are forwards and backwards, and which is which is not known.
        else -> "Move over your last photo"
    }
}
