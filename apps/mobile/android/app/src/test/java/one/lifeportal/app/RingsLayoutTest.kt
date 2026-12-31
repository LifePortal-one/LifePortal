package one.lifeportal.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** LP-569: the Food widget's rings are whole and in the middle, at any size of the widget. */
class RingsLayoutTest {
    private val sizes = listOf(400f, 600f, 850f, 1000f).flatMap { width -> listOf(150f, 220f, 320f, 520f).map { width to it } }

    @Test
    fun fourRingsAreNeverCutAndSitInTheMiddle() = sizes.forEach { (width, height) ->
        val at = RingsLayout.wide(width, height)
        val bottom = at.cy + at.radius + at.labelSize * 2.7f
        assertTrue("$width x $height is cut at the top", at.top >= 0.9f)
        assertTrue("$width x $height is cut below", bottom <= height - 0.9f)
        assertEquals("$width x $height is not in the middle", at.top, height - bottom, 0.5f)
        assertTrue("$width x $height: the rings touch", at.radius * RingsLayout.OUTER * 2 < width / 4)
    }

    @Test
    fun theOneRingIsNeverCutEither() = sizes.forEach { (width, height) ->
        val at = RingsLayout.narrow(width * 0.4f, height)
        assertTrue(at.radius > 0)
        assertTrue(at.top >= 0.9f)
        assertTrue(at.cy + at.radius + at.labelSize * 1.5f <= height - 0.9f)
    }
}
