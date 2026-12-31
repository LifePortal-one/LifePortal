package one.lifeportal.app

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.os.Bundle
import android.view.View
import android.widget.RemoteViews
import androidx.core.content.ContextCompat
import kotlin.math.abs
import kotlin.math.min

/**
 * LP-143: Food on the home screen, like the app's card: the four rings (two or three columns wide)
 * or the calories ring with three macro bars (narrow), + to log in the app, and one-tap buttons
 * for the foods most logged at this meal.
 */
class LpTodayWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) = draw(context, manager, ids)

    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) =
        draw(context, manager, intArrayOf(id))

    companion object {
        private val QUICK = intArrayOf(R.id.lp_quick1, R.id.lp_quick2)

        fun draw(context: Context, manager: AppWidgetManager, ids: IntArray) {
            val snapshot = LpWidgetData.read(context)
            for (id in ids) {
                val views = RemoteViews(context.packageName, R.layout.lp_widget_today)
                views.setOnClickPendingIntent(R.id.lp_widget_root, LpWidgetData.openApp(context, "/nutrition", 1430))
                views.setOnClickPendingIntent(R.id.lp_add, LpWidgetData.openApp(context, "/nutrition?log=1", 1433))
                val food = snapshot?.let { LpWidgetData.foodNow(it) }
                if (snapshot == null || food == null) {
                    views.setViewVisibility(R.id.lp_rings, View.GONE)
                    views.setViewVisibility(R.id.lp_quick, View.GONE)
                    views.setViewVisibility(R.id.lp_empty, View.VISIBLE)
                    views.setTextViewText(R.id.lp_streak, "")
                    manager.updateAppWidget(id, views)
                    continue
                }
                views.setViewVisibility(R.id.lp_empty, View.GONE)
                views.setViewVisibility(R.id.lp_rings, View.VISIBLE)
                views.setTextViewText(R.id.lp_streak, if (food.streakDays > 1) "🔥 ${food.streakDays}" else "")
                val options = manager.getAppWidgetOptions(id)
                val widthDp = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH).takeIf { it > 0 } ?: 160
                val heightDp = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT).takeIf { it > 0 } ?: 160
                val wide = widthDp >= 220
                val slot = LpWidgetData.slotNow()
                val quick = if (wide && heightDp >= 150) food.quickLog[slot].orEmpty().take(2) else emptyList()
                val ringsHeightDp = (heightDp - 24 - 28 - (if (quick.isEmpty()) 0 else 34)).coerceAtLeast(60)
                views.setImageViewBitmap(R.id.lp_rings, picture(context, food, snapshot.palette, wide, widthDp - 24, ringsHeightDp))
                views.setViewVisibility(R.id.lp_quick, if (quick.isEmpty()) View.GONE else View.VISIBLE)
                QUICK.forEachIndexed { index, view ->
                    val item = quick.getOrNull(index)
                    views.setViewVisibility(view, if (item == null) View.GONE else View.VISIBLE)
                    if (item != null) {
                        views.setTextViewText(view, "+ ${item.name} ${item.amount}${item.unit}")
                        views.setOnClickPendingIntent(view, quickLogIntent(context, item, slot, 1440 + index))
                    }
                }
                manager.updateAppWidget(id, views)
            }
        }

        private fun quickLogIntent(context: Context, item: LpWidgetData.QuickFood, slot: String, code: Int): PendingIntent {
            val intent = Intent(context, LpWidgetReceiver::class.java)
                .setAction(LpWidgetReceiver.ACTION_QUICK_LOG)
                .putExtra("foodId", item.foodId)
                .putExtra("name", item.name)
                .putExtra("amount", item.amount)
                .putExtra("unit", item.unit)
                .putExtra("energyKcal", item.energyKcal)
                .putExtra("proteinMg", item.proteinMg)
                .putExtra("carbMg", item.carbMg)
                .putExtra("fatMg", item.fatMg)
                .putExtra("slot", slot)
            return PendingIntent.getBroadcast(context, code, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        }

        private data class Metric(val label: String, val value: Int, val target: Int?, val unit: String, val colour: Int)

        private fun left(metric: Metric): String {
            val target = metric.target ?: return "No goal"
            val remaining = target - metric.value
            return "${LpWidgetData.number(abs(remaining))} ${if (remaining < 0) "over" else "left"}"
        }

        /** The rings (and bars), drawn as one picture because a widget cannot draw arcs itself. */
        private fun picture(context: Context, food: LpWidgetData.Food, palette: LpWidgetData.Palette, wide: Boolean, widthDp: Int, heightDp: Int): Bitmap {
            val density = context.resources.displayMetrics.density
            // Kept small: a widget's pictures share a memory limit.
            val scale = min(density, 2.5f)
            val width = (widthDp * scale).toInt().coerceIn(120, 1000)
            val height = (heightDp * scale).toInt().coerceIn(80, 520)
            val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bitmap)
            val text = ContextCompat.getColor(context, R.color.lp_widget_text)
            val muted = ContextCompat.getColor(context, R.color.lp_widget_muted)
            val track = ContextCompat.getColor(context, R.color.lp_widget_muted) and 0x33FFFFFF
            val metrics = listOf(
                Metric("Calories", food.eatenKcal, food.targetKcal, "kcal", palette.kcal),
                Metric("Protein", food.proteinEatenG, food.proteinTargetG, "g", palette.protein),
                Metric("Carbs", food.carbEatenG, food.carbTargetG, "g", palette.carb),
                Metric("Fat", food.fatEatenG, food.fatTargetG, "g", palette.fat),
            )
            val paint = Paint(Paint.ANTI_ALIAS_FLAG)
            fun ring(cx: Float, cy: Float, radius: Float, metric: Metric) {
                val stroke = radius * RingsLayout.STROKE
                paint.style = Paint.Style.STROKE
                paint.strokeWidth = stroke
                paint.strokeCap = Paint.Cap.ROUND
                paint.color = track
                val box = RectF(cx - radius, cy - radius, cx + radius, cy + radius)
                canvas.drawArc(box, 0f, 360f, false, paint)
                val target = metric.target
                val ratio = if (target != null && target > 0) (metric.value.toFloat() / target).coerceIn(0f, 1f) else 0f
                if (ratio > 0f) {
                    paint.color = if (target != null && metric.value > target) palette.danger else metric.colour
                    canvas.drawArc(box, -90f, 360f * ratio, false, paint)
                }
                paint.style = Paint.Style.FILL
                paint.textAlign = Paint.Align.CENTER
                paint.color = text
                paint.typeface = Typeface.DEFAULT_BOLD
                paint.textSize = radius * 0.5f
                val value = LpWidgetData.number(metric.value)
                while (paint.measureText(value) > radius * 1.5f && paint.textSize > 8f) paint.textSize -= 1f
                canvas.drawText(value, cx, cy + paint.textSize * 0.25f, paint)
                paint.typeface = Typeface.DEFAULT
                paint.color = muted
                paint.textSize = radius * 0.3f
                canvas.drawText(metric.unit, cx, cy + radius * 0.55f, paint)
            }
            if (wide) {
                val column = width / 4f
                val (radius, cy, labelSize) = RingsLayout.wide(width.toFloat(), height.toFloat())
                metrics.forEachIndexed { index, metric ->
                    val cx = column * index + column / 2
                    ring(cx, cy, radius, metric)
                    paint.textAlign = Paint.Align.CENTER
                    paint.color = text
                    paint.typeface = Typeface.DEFAULT_BOLD
                    paint.textSize = labelSize
                    canvas.drawText(metric.label, cx, cy + radius + labelSize * 1.3f, paint)
                    paint.typeface = Typeface.DEFAULT
                    paint.color = muted
                    paint.textSize = labelSize * 0.9f
                    canvas.drawText(left(metric), cx, cy + radius + labelSize * 2.45f, paint)
                }
            } else {
                // The app's half-width card: calories as a ring, the three macros as bars beside it.
                // Sized to the narrower of height and width, so labels and values never run together.
                // The ring and its "left" line are centred top to bottom, like the bars beside them.
                val (radius, cy, labelSize) = RingsLayout.narrow(width.toFloat(), height.toFloat())
                val cx = radius * RingsLayout.OUTER + 2
                ring(cx, cy, radius, metrics[0])
                paint.textAlign = Paint.Align.CENTER
                paint.color = muted
                paint.textSize = labelSize * 0.85f
                canvas.drawText(left(metrics[0]), cx, cy + radius + labelSize * 1.2f, paint)
                val x0 = cx + radius + width * 0.08f
                val x1 = width - 4f
                val row = labelSize * 2.6f
                val first = (height - row * 3) / 2f
                metrics.drop(1).forEachIndexed { index, metric ->
                    val top = first + row * index + labelSize * 0.2f
                    val over = metric.target != null && metric.value > metric.target
                    paint.textSize = labelSize
                    paint.textAlign = Paint.Align.LEFT
                    paint.color = text
                    canvas.drawText(metric.label, x0, top + labelSize, paint)
                    paint.textAlign = Paint.Align.RIGHT
                    paint.color = if (over) palette.danger else muted
                    canvas.drawText("${metric.value} g", x1, top + labelSize, paint)
                    val barTop = top + labelSize * 1.45f
                    val barHeight = labelSize * 0.45f
                    paint.color = track
                    canvas.drawRoundRect(RectF(x0, barTop, x1, barTop + barHeight), barHeight, barHeight, paint)
                    val target = metric.target
                    val ratio = if (target != null && target > 0) (metric.value.toFloat() / target).coerceIn(0f, 1f) else 0f
                    if (ratio > 0f) {
                        paint.color = if (over) palette.danger else metric.colour
                        canvas.drawRoundRect(RectF(x0, barTop, x0 + (x1 - x0) * ratio, barTop + barHeight), barHeight, barHeight, paint)
                    }
                }
            }
            return bitmap
        }
    }
}
