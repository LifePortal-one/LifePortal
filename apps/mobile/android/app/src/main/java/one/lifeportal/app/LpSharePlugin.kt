package one.lifeportal.app

import android.content.Intent
import android.net.Uri
import android.os.Build
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import java.util.UUID
import kotlin.concurrent.thread

/**
 * LP-151: photos and videos shared to LifePortal from another app (Photos, the camera, a chat).
 * Android starts the app with `ACTION_SEND` / `ACTION_SEND_MULTIPLE`; this copies what was shared
 * into the app's cache (the other app's permission to read it ends with the intent) and hands the
 * page the files as `shared` `{items: [{path, type}]}`, kept until the page listens. The page asks
 * what to do with them: log a meal, or post. At most 16 items, images and videos only.
 *
 * LP-457: shared text (a link from a browser or a shop's app) is handed over as `shared`
 * `{items: [], link, title}` when it holds an http(s) link; the page offers to make it a wish.
 */
@CapacitorPlugin(name = "LpShare")
class LpSharePlugin : Plugin() {

    override fun load() {
        handleOnNewIntent(activity?.intent ?: return)
    }

    override fun handleOnNewIntent(intent: Intent) {
        val action = intent.action
        if (action != Intent.ACTION_SEND && action != Intent.ACTION_SEND_MULTIPLE) return
        if (action == Intent.ACTION_SEND && intent.type?.startsWith("text/") == true) {
            val text = intent.getStringExtra(Intent.EXTRA_TEXT).orEmpty()
            val subject = intent.getStringExtra(Intent.EXTRA_SUBJECT).orEmpty()
            intent.action = Intent.ACTION_MAIN
            intent.removeExtra(Intent.EXTRA_TEXT)
            val link = LINK.find(text)?.value ?: return
            notifyListeners(
                "shared",
                JSObject().put("items", JSArray()).put("link", link.take(2000)).put("title", subject.ifBlank { text.replace(link, "").trim() }.take(160)),
                true,
            )
            return
        }
        val uris = sharedUris(intent)
        // Handled once: a later recreation of the activity must not offer it again.
        intent.action = Intent.ACTION_MAIN
        intent.removeExtra(Intent.EXTRA_STREAM)
        if (uris.isEmpty()) return
        thread {
            val items = JSArray()
            uris.take(MAX_ITEMS).forEach { uri -> copy(uri)?.let(items::put) }
            if (items.length() > 0) notifyListeners("shared", JSObject().put("items", items), true)
        }
    }

    @Suppress("DEPRECATION")
    private fun sharedUris(intent: Intent): List<Uri> = when (intent.action) {
        Intent.ACTION_SEND -> listOfNotNull(
            if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java) else intent.getParcelableExtra(Intent.EXTRA_STREAM),
        )
        else -> (if (Build.VERSION.SDK_INT >= 33) intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java) else intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)) ?: emptyList()
    }

    private fun copy(uri: Uri): JSObject? {
        val resolver = context.contentResolver
        val type = resolver.getType(uri) ?: return null
        if (!type.startsWith("image/") && !type.startsWith("video/")) return null
        val ext = when {
            type == "image/png" -> "png"
            type == "image/webp" -> "webp"
            type == "image/heic" || type == "image/heif" -> "heic"
            type.startsWith("image/") -> "jpg"
            type == "video/quicktime" -> "mov"
            type == "video/webm" -> "webm"
            else -> "mp4"
        }
        return try {
            val folder = File(context.cacheDir, "shared").apply { mkdirs() }
            // Earlier shares are no longer needed once a new one arrives.
            folder.listFiles()?.filter { System.currentTimeMillis() - it.lastModified() > 60 * 60 * 1000 }?.forEach { it.delete() }
            val target = File(folder, "lp-shared-${UUID.randomUUID()}.$ext")
            resolver.openInputStream(uri)?.use { input -> target.outputStream().use { input.copyTo(it) } } ?: return null
            JSObject().put("path", Uri.fromFile(target).toString()).put("type", type)
        } catch (_: Exception) {
            null
        }
    }

    companion object {
        private const val MAX_ITEMS = 16
        private val LINK = Regex("https?://[^\\s<>\"']+", RegexOption.IGNORE_CASE)
    }
}
