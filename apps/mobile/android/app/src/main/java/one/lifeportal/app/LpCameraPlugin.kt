package one.lifeportal.app

import android.content.Intent
import android.util.Base64
import androidx.activity.result.ActivityResult
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File

/**
 * LP-179: opens `LpCameraActivity` (the native progress-photo camera) and answers with
 * `{result: "photo", dataUrl, camera?}`, `{result: "cancel"}` or `{result: "denied"}`, like the iOS plugin.
 */
@CapacitorPlugin(name = "LpCamera")
class LpCameraPlugin : Plugin() {
    @PluginMethod
    fun capture(call: PluginCall) {
        val intent = Intent(context, LpCameraActivity::class.java)
            .putExtra(LpCameraActivity.EXTRA_TITLE, call.getString("title") ?: "")
            .putExtra(LpCameraActivity.EXTRA_HINT, call.getString("hint") ?: "")
            .putExtra(LpCameraActivity.EXTRA_FRONT, (call.getString("facing") ?: "user") == "user")
            .putExtra(LpCameraActivity.EXTRA_TIMER, call.getInt("timer") ?: 3)
            .putExtra(LpCameraActivity.EXTRA_OPACITY, call.getFloat("guideOpacity") ?: 0.35f)
        intent.putExtra(LpCameraActivity.EXTRA_AUTO, call.getBoolean("auto", false) == true)
        intent.putExtra(LpCameraActivity.EXTRA_POSE, call.getString("pose") ?: "front")
        call.getString("guideUrl")?.let { intent.putExtra(LpCameraActivity.EXTRA_GUIDE, it) }
        call.getString("overlay")?.let { intent.putExtra(LpCameraActivity.EXTRA_OVERLAY, it) }
        // LP-568: the last photo itself, when the page had fetched it ahead. An Intent cannot carry it.
        LpCameraActivity.guideAhead = picture(call.getString("guide"))
        startActivityForResult(call, intent, "cameraResult")
    }

    /**
     * LP-568: the last photo for a camera that opened before the page knew it (`guide`, a data URL,
     * or `guideUrl`, its link). Nothing happens when the camera is closed again.
     */
    @PluginMethod
    fun setGuide(call: PluginCall) {
        val picture = picture(call.getString("guide"))
        val address = call.getString("guideUrl")
        LpCameraActivity.onScreen?.get()?.let { camera -> camera.runOnUiThread { camera.setGuide(picture, address) } }
        call.resolve()
    }

    private fun picture(dataUrl: String?): ByteArray? = try {
        dataUrl?.let { Base64.decode(it.substringAfter(","), Base64.DEFAULT) }
    } catch (_: IllegalArgumentException) {
        null
    }

    @ActivityCallback
    private fun cameraResult(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        val data = result.data
        val kind = data?.getStringExtra(LpCameraActivity.RESULT_KIND) ?: "cancel"
        val path = data?.getStringExtra(LpCameraActivity.RESULT_PATH)
        if (kind != "photo" || path == null) {
            call.resolve(JSObject().put("result", kind))
            return
        }
        val file = File(path)
        val encoded = Base64.encodeToString(file.readBytes(), Base64.NO_WRAP)
        file.delete()
        val answer = JSObject().put("result", "photo").put("dataUrl", "data:image/jpeg;base64,$encoded")
        // LP-501: how the phone was held: down (three numbers), then the focal length.
        data.getDoubleArrayExtra(LpCameraActivity.RESULT_HELD)?.takeIf { it.size == 4 }?.let { held ->
            val down = JSArray()
            for (index in 0..2) down.put(held[index])
            answer.put("camera", JSObject().put("down", down).put("focal", held[3]))
        }
        call.resolve(answer)
    }
}
