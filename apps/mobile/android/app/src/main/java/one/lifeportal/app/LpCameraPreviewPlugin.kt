package one.lifeportal.app

import android.Manifest
import android.annotation.SuppressLint
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.drawable.ColorDrawable
import android.util.Base64
import android.view.View
import android.view.ViewGroup
import androidx.camera.core.CameraSelector
import androidx.camera.core.FocusMeteringAction
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.video.FallbackStrategy
import androidx.camera.video.FileOutputOptions
import androidx.camera.video.Quality
import androidx.camera.video.QualitySelector
import androidx.camera.video.Recorder
import androidx.camera.video.Recording
import androidx.camera.video.VideoCapture
import androidx.camera.video.VideoRecordEvent
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.concurrent.Executors
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * LP-182: the phone's camera *behind* the web page (CameraX), for the app's own camera screens.
 * The page draws everything and leaves a transparent window; this puts the live picture there
 * (CSS pixels, which are dp), takes full-quality photos, reads retail barcodes from the live
 * picture with ML Kit (`barcode` events) and focuses where tapped. The volume keys reach the page
 * through `LpShutter` as before.
 */
@CapacitorPlugin(
    name = "LpCameraPreview",
    permissions = [
        Permission(alias = "camera", strings = [Manifest.permission.CAMERA]),
        Permission(alias = "microphone", strings = [Manifest.permission.RECORD_AUDIO]),
    ],
)
class LpCameraPreviewPlugin : Plugin() {
    private var previewView: PreviewView? = null
    private var imageCapture: ImageCapture? = null
    private var camera: androidx.camera.core.Camera? = null
    private var provider: ProcessCameraProvider? = null
    private var webBackground: Int = Color.WHITE
    private var readBarcodes = false
    // LP-183: the post camera records video (hold the shutter) and mirrors front photos as seen.
    private var video = false
    private var mirrorFront = false
    private var front = false
    private var videoCapture: VideoCapture<Recorder>? = null
    private var recording: Recording? = null
    private var stopping: PluginCall? = null
    private var finished: JSObject? = null
    private var lastRead = 0L
    private val worker = Executors.newSingleThreadExecutor()
    private val scanner by lazy {
        BarcodeScanning.getClient(
            BarcodeScannerOptions.Builder()
                .setBarcodeFormats(Barcode.FORMAT_EAN_13, Barcode.FORMAT_EAN_8, Barcode.FORMAT_UPC_A, Barcode.FORMAT_UPC_E, Barcode.FORMAT_CODE_128)
                .build(),
        )
    }

    private fun density() = context.resources.displayMetrics.density

    @PluginMethod
    fun start(call: PluginCall) {
        if (getPermissionState("camera") != PermissionState.GRANTED) {
            requestPermissionForAlias("camera", call, "afterPermission")
            return
        }
        open(call)
    }

    @PermissionCallback
    private fun afterPermission(call: PluginCall) {
        if (getPermissionState("camera") == PermissionState.GRANTED) open(call) else call.reject("Camera access was not allowed.", "DENIED")
    }

    private fun open(call: PluginCall) {
        readBarcodes = call.getBoolean("barcodes") ?: false
        video = call.getBoolean("video") ?: false
        mirrorFront = call.getBoolean("mirrorFront") ?: false
        front = (call.getString("facing") ?: "back") == "front"
        activity.runOnUiThread {
            val webView = bridge.webView
            val parent = webView.parent as ViewGroup
            val view = previewView ?: PreviewView(context).also {
                // A TextureView, so it can sit behind the web view and move with it.
                it.implementationMode = PreviewView.ImplementationMode.COMPATIBLE
                it.scaleType = PreviewView.ScaleType.FILL_CENTER
                parent.addView(it, 0, ViewGroup.LayoutParams(1, 1))
                previewView = it
                webBackground = (webView.background as? ColorDrawable)?.color ?: Color.WHITE
                webView.setBackgroundColor(Color.TRANSPARENT)
            }
            place(view, call)
            bind(view) { call.resolve() }
        }
    }

    /** The camera's use cases on the chosen side: preview and photos, plus barcodes or video. */
    private fun bind(view: PreviewView, done: () -> Unit) {
        val future = ProcessCameraProvider.getInstance(context)
        future.addListener({
            val cameraProvider = future.get()
            provider = cameraProvider
            val preview = Preview.Builder().build().also { it.setSurfaceProvider(view.surfaceProvider) }
            val capture = ImageCapture.Builder().setCaptureMode(ImageCapture.CAPTURE_MODE_MAXIMIZE_QUALITY).build()
            imageCapture = capture
            val selector = if (front) CameraSelector.DEFAULT_FRONT_CAMERA else CameraSelector.DEFAULT_BACK_CAMERA
            cameraProvider.unbindAll()
            camera = when {
                video -> {
                    val recorder = Recorder.Builder().setQualitySelector(QualitySelector.from(Quality.HD, FallbackStrategy.lowerQualityOrHigherThan(Quality.SD))).build()
                    val videoUse = VideoCapture.withOutput(recorder)
                    videoCapture = videoUse
                    cameraProvider.bindToLifecycle(activity, selector, preview, capture, videoUse)
                }
                readBarcodes -> {
                    val analysis = ImageAnalysis.Builder().setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build()
                    analysis.setAnalyzer(worker) { frame -> read(frame) }
                    cameraProvider.bindToLifecycle(activity, selector, preview, capture, analysis)
                }
                else -> cameraProvider.bindToLifecycle(activity, selector, preview, capture)
            }
            done()
        }, ContextCompat.getMainExecutor(context))
    }

    @PluginMethod
    fun flip(call: PluginCall) {
        val requested = call.getString("facing")
        front = if (requested != null) requested == "front" else !front
        activity.runOnUiThread {
            val view = previewView ?: return@runOnUiThread call.reject("The camera is not running.")
            bind(view) { call.resolve() }
        }
    }

    @PluginMethod
    fun startRecording(call: PluginCall) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "afterMicrophone")
            return
        }
        record(call, true)
    }

    @PermissionCallback
    private fun afterMicrophone(call: PluginCall) {
        // Without the microphone a video is still recorded, silent: better than no video.
        record(call, getPermissionState("microphone") == PermissionState.GRANTED)
    }

    @SuppressLint("MissingPermission")
    private fun record(call: PluginCall, withAudio: Boolean) {
        val videoUse = videoCapture ?: return call.reject("Not recording video here.")
        finished = null
        val file = File(context.cacheDir, "lp-recorded-${System.currentTimeMillis()}.mp4")
        val pending = videoUse.output.prepareRecording(context, FileOutputOptions.Builder(file).setDurationLimitMillis(31_000).build())
            .let { if (withAudio) it.withAudioEnabled() else it }
        recording = pending.start(ContextCompat.getMainExecutor(context)) { event ->
            if (event is VideoRecordEvent.Finalize) {
                recording = null
                val result = JSObject()
                    .put("path", file.absolutePath)
                    .put("durationMs", event.recordingStats.recordedDurationNanos / 1_000_000)
                    .put("type", "video/mp4")
                val waiting = stopping
                if (waiting != null) {
                    stopping = null
                    if (event.hasError() && event.error != VideoRecordEvent.Finalize.ERROR_DURATION_LIMIT_REACHED) waiting.reject("The video could not be saved.") else waiting.resolve(result)
                } else {
                    // Stopped by the length limit before the page asked: kept for its stopRecording.
                    finished = result
                }
            }
        }
        call.resolve()
    }

    @PluginMethod
    fun stopRecording(call: PluginCall) {
        finished?.let {
            finished = null
            return call.resolve(it)
        }
        val active = recording ?: return call.reject("Not recording.")
        stopping = call
        active.stop()
    }

    @androidx.annotation.OptIn(androidx.camera.core.ExperimentalGetImage::class)
    private fun read(frame: ImageProxy) {
        val now = System.currentTimeMillis()
        val image = frame.image
        if (now - lastRead < 250 || image == null) return frame.close()
        lastRead = now
        scanner.process(InputImage.fromMediaImage(image, frame.imageInfo.rotationDegrees))
            .addOnSuccessListener { found ->
                retailCodes(found).firstOrNull()?.let { notifyListeners("barcode", JSObject().put("code", it)) }
            }
            .addOnCompleteListener { frame.close() }
    }

    private fun place(view: View, call: PluginCall) {
        val scale = density()
        val width = ((call.getDouble("width") ?: (bridge.webView.width / scale).toDouble()) * scale).roundToInt()
        val height = ((call.getDouble("height") ?: (bridge.webView.height / scale).toDouble()) * scale).roundToInt()
        view.layoutParams = view.layoutParams.apply {
            this.width = max(1, width)
            this.height = max(1, height)
        }
        view.x = ((call.getDouble("x") ?: 0.0) * scale).toFloat()
        view.y = ((call.getDouble("y") ?: 0.0) * scale).toFloat()
        view.requestLayout()
    }

    @PluginMethod
    fun setRect(call: PluginCall) {
        activity.runOnUiThread {
            previewView?.let { place(it, call) }
            call.resolve()
        }
    }

    @PluginMethod
    fun setVisible(call: PluginCall) {
        val visible = call.getBoolean("visible") ?: true
        activity.runOnUiThread {
            previewView?.visibility = if (visible) View.VISIBLE else View.INVISIBLE
            call.resolve()
        }
    }

    @PluginMethod
    fun focus(call: PluginCall) {
        activity.runOnUiThread {
            val view = previewView
            val scale = density()
            if (view != null) {
                val point = view.meteringPointFactory.createPoint(((call.getDouble("x") ?: 0.0) * scale).toFloat(), ((call.getDouble("y") ?: 0.0) * scale).toFloat())
                camera?.cameraControl?.startFocusAndMetering(FocusMeteringAction.Builder(point).build())
            }
            call.resolve()
        }
    }

    @PluginMethod
    fun takePhoto(call: PluginCall) {
        val capture = imageCapture ?: return call.reject("The camera is not running.")
        capture.takePicture(worker, object : ImageCapture.OnImageCapturedCallback() {
            override fun onCaptureSuccess(image: ImageProxy) {
                val rotation = image.imageInfo.rotationDegrees
                val raw = image.toBitmap()
                image.close()
                // A selfie in the post camera is kept as it was seen on screen.
                val mirror = front && mirrorFront
                val upright = if (rotation == 0 && !mirror) raw else Bitmap.createBitmap(raw, 0, 0, raw.width, raw.height, Matrix().apply {
                    postRotate(rotation.toFloat())
                    if (mirror) postScale(-1f, 1f)
                }, true)
                val scale = min(1f, 2400f / max(upright.width, upright.height))
                val sized = if (scale < 1f) Bitmap.createScaledBitmap(upright, (upright.width * scale).roundToInt(), (upright.height * scale).roundToInt(), true) else upright
                val out = ByteArrayOutputStream()
                sized.compress(Bitmap.CompressFormat.JPEG, 90, out)
                call.resolve(JSObject().put("dataUrl", "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)))
            }
            override fun onError(exception: ImageCaptureException) {
                call.reject("The photo could not be taken.")
            }
        })
    }

    @PluginMethod
    fun stop(call: PluginCall) {
        activity.runOnUiThread {
            recording?.stop()
            recording = null
            videoCapture = null
            provider?.unbindAll()
            provider = null
            camera = null
            imageCapture = null
            previewView?.let { (it.parent as? ViewGroup)?.removeView(it) }
            previewView = null
            bridge.webView.setBackgroundColor(webBackground)
            call.resolve()
        }
    }
}
