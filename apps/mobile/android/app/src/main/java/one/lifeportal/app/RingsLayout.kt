package one.lifeportal.app

import kotlin.math.min

/**
 * LP-569: where the Food widget's rings go in their picture. A ring's line is drawn half outside its
 * radius, so the room it takes is [OUTER] radii: left out, its edge was cut off. The rings and the
 * lines under them are one block, in the middle of the height there is.
 */
data class RingsLayout(val radius: Float, val cy: Float, val labelSize: Float) {
    val top get() = cy - radius * OUTER

    companion object {
        /** The line's width, in radii. */
        const val STROKE = 0.16f
        const val OUTER = 1 + STROKE / 2

        /** A hair of room, so a rounded edge is not cut either. */
        private const val EDGE = 1f

        /** Four rings in a row, each with its name and what is left under it. */
        fun wide(width: Float, height: Float): RingsLayout {
            val column = width / 4
            return of(column * 0.38f, height, min(column * 0.16f, height * 0.11f), 2.7f)
        }

        /** The calories ring beside the bars, with one line under it. */
        fun narrow(width: Float, height: Float): RingsLayout =
            of(width * 0.2f, height, min(height * 0.1f, width * 0.07f), 1.5f)

        /** [lines]: from the circle down to the end of the text under it, in label sizes. */
        private fun of(widest: Float, height: Float, labelSize: Float, lines: Float): RingsLayout {
            val text = labelSize * lines
            val radius = min(widest, (height - text - EDGE * 2) / (OUTER + 1))
            val block = radius * (OUTER + 1) + text
            return RingsLayout(radius, (height - block) / 2 + radius * OUTER, labelSize)
        }
    }
}
