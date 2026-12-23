package one.lifeportal.app

import kotlin.math.sin
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** LP-501: when the camera takes the photo by itself. */
class PoseMatchTest {
    private val guide = mapOf(
        "nose" to PosePoint(0.375, 0.12),
        "leftShoulder" to PosePoint(0.44, 0.24), "rightShoulder" to PosePoint(0.31, 0.24),
        "leftWrist" to PosePoint(0.47, 0.5), "rightWrist" to PosePoint(0.28, 0.5),
        "leftHip" to PosePoint(0.41, 0.5), "rightHip" to PosePoint(0.34, 0.5),
        "leftAnkle" to PosePoint(0.41, 0.9), "rightAnkle" to PosePoint(0.34, 0.9),
    )

    private fun moved(dx: Double = 0.0, dy: Double = 0.0, scale: Double = 1.0) =
        guide.mapValues { (_, p) -> PosePoint(0.375 + (p.x - 0.375) * scale + dx, 0.5 + (p.y - 0.5) * scale + dy) }

    private fun hint(now: Map<String, PosePoint>, facing: String = "front") =
        (PoseMatcher.of(guide, facing)!!.read(now, 0.0) as PoseAdvice.Hint).text

    @Test fun saysWhatToChange() {
        assertEquals("Step back a little", hint(moved(scale = 1.15)))
        assertEquals("Come a little closer", hint(moved(scale = 0.85)))
        assertEquals("Move a little to your right", hint(moved(dx = 0.08)))
        assertEquals("Move a little to your left", hint(moved(dx = 0.08), "back"))
        assertEquals("Move over your last photo", hint(moved(dx = 0.08), "side"))
        assertEquals("Tilt the phone down a little", hint(moved(dy = 0.08)))
        assertEquals("Stand where your last photo shows you", hint(emptyMap()))
        assertEquals("Make sure all of you shows", hint(guide.filterKeys { "Ankle" !in it && "Wrist" !in it }))
        assertEquals("Match the pose in your last photo", hint(guide + ("leftWrist" to PosePoint(0.62, 0.3)) + ("rightWrist" to PosePoint(0.13, 0.3))))
    }

    @Test fun takesItOnceStillForThreeSeconds() {
        val matcher = PoseMatcher.of(guide, "front")!!
        var at = 0.0
        while (true) {
            // The trembling of a real reading, well under a real movement.
            val advice = matcher.read(moved(dx = 0.002 * sin(at * 40), dy = 0.01), at)
            if (advice is PoseAdvice.Shoot) break
            assertTrue(advice is PoseAdvice.Hold)
            at += 0.15
            assertTrue(at < 5)
        }
        assertTrue(at >= PoseMatcher.HOLD_SECONDS)
    }

    @Test fun startsAgainAfterMoving() {
        val matcher = PoseMatcher.of(guide, "front")!!
        matcher.read(moved(), 0.0)
        assertEquals(PoseAdvice.Hold(1.0), matcher.read(moved(), 2.0))
        assertEquals(PoseAdvice.Hold(PoseMatcher.HOLD_SECONDS), matcher.read(moved(dx = 0.03), 2.5))
        assertTrue(matcher.read(moved(scale = 1.3), 3.0) is PoseAdvice.Hint)
        assertEquals(PoseAdvice.Hold(PoseMatcher.HOLD_SECONDS), matcher.read(moved(), 9.0))
    }

    @Test fun leavesACloseUpToTheTimer() {
        assertNull(PoseMatcher.of(guide.filterKeys { it == "nose" || "Shoulder" in it }, "front"))
    }
}
