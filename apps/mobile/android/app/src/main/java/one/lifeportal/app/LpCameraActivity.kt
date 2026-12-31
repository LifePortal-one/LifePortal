package one.lifeportal.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.drawable.GradientDrawable
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.hardware.camera2.CameraCharacteristics
import android.net.Uri
import android.os.Bundle
import android.os.CountDownTimer
import android.os.SystemClock
import android.util.Base64
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.SeekBar
import android.widget.TextView
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.camera.camera2.interop.Camera2CameraInfo
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.FocusMeteringAction
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.pose.Pose
import com.google.mlkit.vision.pose.PoseDetection
import com.google.mlkit.vision.pose.PoseDetector
import com.google.mlkit.vision.pose.PoseLandmark
import com.google.mlkit.vision.pose.defaults.PoseDetectorOptions
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.lang.ref.WeakReference
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * LP-179: the progress-photo camera, native (CameraX). A real photo instead of a frame from the
 * web's video stream; tap to focus, pinch to zoom, the volume keys (and a camera key) take the
 * shot. The web decides what shows: the angle's name and hint, the last photo as a guide or the
 * example outline, and the timer. The photo is written to the cache (an Intent cannot carry it).
 *
 * LP-501: with a last photo to match, the timer starts on Auto: the camera reads the body's position
 * a few times a second (ML Kit, on the phone), says what to change, and takes three photos once the
 * person stands the same way and holds still, keeping the sharpest. How the phone was held goes back
 * with the photo, so two photos can be lined up later.
 *
 * `LpCameraPlugin` hands the photo back as a data URL. Never mirrored; at most 2400 px on its long edge.
 */
class LpCameraActivity : AppCompatActivity() {
    companion object {
        const val EXTRA_TITLE = "title"
        const val EXTRA_HINT = "hint"
        const val EXTRA_GUIDE = "guideUrl"
        const val EXTRA_OVERLAY = "overlay"
        const val EXTRA_FRONT = "front"
        const val EXTRA_TIMER = "timer"
        const val EXTRA_OPACITY = "guideOpacity"
        const val EXTRA_AUTO = "auto"
        const val EXTRA_POSE = "pose"
        const val RESULT_PATH = "path"
        const val RESULT_HELD = "held"
        const val RESULT_KIND = "result"
        private const val MAX_EDGE = 2400
        private const val PERMISSION = 7
        /** LP-568: the last photo for the camera about to open; taken once. */
        @Volatile var guideAhead: ByteArray? = null
        /** The camera on screen, for a last photo that comes later. */
        @Volatile var onScreen: WeakReference<LpCameraActivity>? = null

        /** The timer's Auto, beside its seconds (0: off). */
        private const val AUTO = -1
        private val JOINTS = mapOf(
            "nose" to PoseLandmark.NOSE,
            "leftShoulder" to PoseLandmark.LEFT_SHOULDER, "rightShoulder" to PoseLandmark.RIGHT_SHOULDER,
            "leftElbow" to PoseLandmark.LEFT_ELBOW, "rightElbow" to PoseLandmark.RIGHT_ELBOW,
            "leftWrist" to PoseLandmark.LEFT_WRIST, "rightWrist" to PoseLandmark.RIGHT_WRIST,
            "leftHip" to PoseLandmark.LEFT_HIP, "rightHip" to PoseLandmark.RIGHT_HIP,
            "leftKnee" to PoseLandmark.LEFT_KNEE, "rightKnee" to PoseLandmark.RIGHT_KNEE,
            "leftAnkle" to PoseLandmark.LEFT_ANKLE, "rightAnkle" to PoseLandmark.RIGHT_ANKLE,
        )
    }

    private lateinit var previewView: PreviewView
    private lateinit var guideView: ImageView
    private lateinit var outlineView: ImageView
    private lateinit var countLabel: TextView
    private lateinit var hintLabel: TextView
    private lateinit var shutter: View
    private lateinit var timerButton: Button
    private lateinit var slider: SeekBar
    private var imageCapture: ImageCapture? = null
    private var camera: Camera? = null
    private var front = true
    private var timer = 3
    private var countdown: CountDownTimer? = null
    private var busy = false
    private val worker = Executors.newSingleThreadExecutor()
    /** Fetches the last photo, apart from `worker`, so a slow one never holds up a photo just taken. */
    private val guideLoader = Executors.newSingleThreadExecutor()
    private var guided = false

    // LP-501: Auto. All but `lastLook` (the analyser's thread) belong to the main thread.
    private lateinit var adviceLabel: TextView
    private val looker = Executors.newSingleThreadExecutor()
    private var detector: PoseDetector? = null
    private var matcher: PoseMatcher? = null
    private var timerTouched = false
    private var lastLook = 0L
    private var best: Bitmap? = null
    private var bestSharpness = 0.0
    private var held: DoubleArray? = null
    private var gravityNow: FloatArray? = null
    private var choosing = false
    private val gravityListener = object : SensorEventListener {
        override fun onSensorChanged(event: SensorEvent) {
            gravityNow = event.values.clone()
        }
        override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
    }

    private val pickMedia = registerForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri: Uri? ->
        choosing = false
        if (uri == null) return@registerForActivityResult
        worker.execute {
            val bitmap = contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it) } ?: return@execute
            deliver(bitmap, null)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Nobody touches the phone while they stand in front of it.
        window.addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN or WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        front = intent.getBooleanExtra(EXTRA_FRONT, true)
        timer = intent.getIntExtra(EXTRA_TIMER, 3)
        setContentView(layout())
        onScreen = WeakReference(this)
        loadGuide()
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) start()
        else ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.CAMERA), PERMISSION)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != PERMISSION) return
        if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) start()
        else finishWith("denied", null)
    }

    override fun onResume() {
        super.onResume()
        val sensors = getSystemService(SENSOR_SERVICE) as SensorManager
        sensors.getDefaultSensor(Sensor.TYPE_GRAVITY)?.let { sensors.registerListener(gravityListener, it, SensorManager.SENSOR_DELAY_UI) }
    }

    override fun onPause() {
        (getSystemService(SENSOR_SERVICE) as SensorManager).unregisterListener(gravityListener)
        super.onPause()
    }

    override fun onDestroy() {
        countdown?.cancel()
        worker.shutdown()
        guideLoader.shutdownNow()
        if (onScreen?.get() === this) onScreen = null
        looker.shutdown()
        detector?.close()
        super.onDestroy()
    }

    /** The volume keys and a camera key take the photo here, as in the phone's own camera. */
    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        if (keyCode == KeyEvent.KEYCODE_VOLUME_UP || keyCode == KeyEvent.KEYCODE_VOLUME_DOWN || keyCode == KeyEvent.KEYCODE_CAMERA) {
            if (event?.repeatCount == 0) shoot()
            return true
        }
        return super.onKeyDown(keyCode, event)
    }

    // ---- camera

    private fun start() {
        val future = ProcessCameraProvider.getInstance(this)
        future.addListener({
            val provider = future.get()
            val preview = Preview.Builder().build().also { it.setSurfaceProvider(previewView.surfaceProvider) }
            val capture = ImageCapture.Builder().setCaptureMode(ImageCapture.CAPTURE_MODE_MAXIMIZE_QUALITY).build()
            imageCapture = capture
            val selector = if (front) CameraSelector.DEFAULT_FRONT_CAMERA else CameraSelector.DEFAULT_BACK_CAMERA
            provider.unbindAll()
            camera = try {
                if (intent.getBooleanExtra(EXTRA_AUTO, false)) {
                    val analysis = ImageAnalysis.Builder().setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build()
                    analysis.setAnalyzer(looker) { frame -> look(frame) }
                    provider.bindToLifecycle(this, selector, preview, capture, analysis)
                } else {
                    provider.bindToLifecycle(this, selector, preview, capture)
                }
            } catch (_: IllegalArgumentException) {
                // A phone whose camera cannot do all three at once keeps the timer.
                provider.unbindAll()
                provider.bindToLifecycle(this, selector, preview, capture)
            }
            matcher?.reset()
            // The last photo guides the way the preview shows: mirrored for the front camera.
            guideView.scaleX = if (front) -1f else 1f
        }, ContextCompat.getMainExecutor(this))
    }

    private fun shoot() {
        if (busy || countdown != null || imageCapture == null) return
        if (timer == 0) return take()
        adviceLabel.visibility = View.GONE
        countLabel.visibility = View.VISIBLE
        // On Auto the button is for when the pose is not found: three seconds to step back.
        countdown = object : CountDownTimer((if (timer == AUTO) 3 else timer) * 1000L, 1000L) {
            override fun onTick(left: Long) {
                countLabel.text = ((left + 999) / 1000).toString()
            }
            override fun onFinish() {
                countdown = null
                countLabel.visibility = View.GONE
                take()
            }
        }.start()
    }

    /** `burst` photos one after another, of which the sharpest is kept. */
    private fun take(burst: Int = 1) {
        if (imageCapture == null) return
        busy = true
        shutter.performHapticFeedback(android.view.HapticFeedbackConstants.VIRTUAL_KEY)
        best = null
        held = howHeld()
        capture(burst)
    }

    private fun capture(left: Int) {
        val capture = imageCapture ?: return
        capture.takePicture(worker, object : ImageCapture.OnImageCapturedCallback() {
            override fun onCaptureSuccess(image: ImageProxy) {
                val rotation = image.imageInfo.rotationDegrees
                val raw = image.toBitmap()
                image.close()
                val upright = if (rotation == 0) raw else Bitmap.createBitmap(raw, 0, 0, raw.width, raw.height, Matrix().apply { postRotate(rotation.toFloat()) }, true)
                val sharpness = sharpness(upright)
                runOnUiThread { taken(upright, sharpness, left - 1) }
            }
            override fun onError(exception: ImageCaptureException) {
                runOnUiThread { taken(null, 0.0, left - 1) }
            }
        })
    }

    private fun taken(photo: Bitmap?, sharpness: Double, left: Int) {
        if (photo != null && (best == null || sharpness > bestSharpness)) {
            best = photo
            bestSharpness = sharpness
        }
        if (left > 0) return capture(left)
        val chosen = best
        best = null
        if (chosen == null) {
            busy = false
            return
        }
        val held = held
        worker.execute { deliver(chosen, held) }
    }

    /**
     * How sharp a photo is, only to choose between photos of the same moment: how much neighbouring
     * pixels differ in a small grey copy (the variance of its Laplacian).
     */
    private fun sharpness(photo: Bitmap): Double {
        val (width, height) = 480 to 640
        val small = Bitmap.createScaledBitmap(photo, width, height, true)
        val pixels = IntArray(width * height)
        small.getPixels(pixels, 0, width, 0, 0, width, height)
        for (index in pixels.indices) pixels[index] = (Color.red(pixels[index]) * 3 + Color.green(pixels[index]) * 6 + Color.blue(pixels[index])) / 10
        var sum = 0.0
        var squares = 0.0
        for (y in 1 until height - 1) for (x in 1 until width - 1) {
            val at = y * width + x
            val value = (4 * pixels[at] - pixels[at - 1] - pixels[at + 1] - pixels[at - width] - pixels[at + width]).toDouble()
            sum += value
            squares += value * value
        }
        val count = (width - 2) * (height - 2)
        return squares / count - (sum / count) * (sum / count)
    }

    /**
     * Which way is down in the photo (x right, y down, z into the scene), then the lens's focal length
     * as a part of the photo's longer edge. Null when the phone cannot say.
     */
    @androidx.annotation.OptIn(androidx.camera.camera2.interop.ExperimentalCamera2Interop::class)
    private fun howHeld(): DoubleArray? {
        val info = camera?.cameraInfo ?: return null
        // The sensor points away from the ground, in the phone's axes: x right, y up, z out of the screen.
        val up = gravityNow ?: return null
        val length = kotlin.math.sqrt((up[0] * up[0] + up[1] * up[1] + up[2] * up[2]).toDouble())
        if (length < 1) return null
        val (x, y, z) = Triple(-up[0] / length, -up[1] / length, -up[2] / length)
        return try {
            val lens = Camera2CameraInfo.from(info)
            val focal = lens.getCameraCharacteristic(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS)?.firstOrNull() ?: return null
            val sensor = lens.getCameraCharacteristic(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE) ?: return null
            val zoom = info.zoomState.value?.zoomRatio ?: 1f
            val part = (focal / max(sensor.width, sensor.height) * zoom).toDouble()
            // The front camera looks the other way: its right is the phone's left.
            if (front) doubleArrayOf(-x, -y, z, part) else doubleArrayOf(x, -y, -z, part)
        } catch (_: IllegalArgumentException) {
            null
        }
    }

    // ---- Auto (LP-501)

    /** Finds the body in the last photo, where it lies on screen. Auto is offered only if it can. */
    private fun prepareMatcher(photo: Bitmap) {
        if (!intent.getBooleanExtra(EXTRA_AUTO, false)) return
        val still = PoseDetection.getClient(PoseDetectorOptions.Builder().setDetectorMode(PoseDetectorOptions.SINGLE_IMAGE_MODE).build())
        still.process(InputImage.fromBitmap(photo, 0))
            .addOnSuccessListener { pose ->
                if (isDestroyed) return@addOnSuccessListener
                previewView.post {
                    matcher = PoseMatcher.of(points(pose, photo.width, photo.height), intent.getStringExtra(EXTRA_POSE) ?: "front")
                    if (matcher != null && !timerTouched && countdown == null) {
                        timer = AUTO
                        timerButton.text = timerText()
                    }
                }
            }
            .addOnCompleteListener { still.close() }
    }

    /** The joints seen, of a picture that fills the stage, in heights of the stage. */
    private fun points(pose: Pose, width: Int, height: Int): Map<String, PosePoint> {
        val (stageWidth, stageHeight) = previewView.width.toDouble() to previewView.height.toDouble()
        if (stageHeight <= 0) return emptyMap()
        val scale = max(stageWidth / width, stageHeight / height)
        return JOINTS.mapNotNull { (name, type) ->
            val joint = pose.getPoseLandmark(type)?.takeIf { it.inFrameLikelihood > 0.6f } ?: return@mapNotNull null
            name to PosePoint(
                ((joint.position.x - width / 2.0) * scale + stageWidth / 2) / stageHeight,
                ((joint.position.y - height / 2.0) * scale + stageHeight / 2) / stageHeight,
            )
        }.toMap()
    }

    @androidx.annotation.OptIn(androidx.camera.core.ExperimentalGetImage::class)
    private fun look(frame: ImageProxy) {
        val now = SystemClock.elapsedRealtime()
        val image = frame.image
        if (image == null || now - lastLook < 150 || matcher == null || timer != AUTO || busy) return frame.close()
        lastLook = now
        val reader = detector ?: PoseDetection.getClient(PoseDetectorOptions.Builder().setDetectorMode(PoseDetectorOptions.STREAM_MODE).build()).also { detector = it }
        val turned = frame.imageInfo.rotationDegrees % 180 != 0
        val (width, height) = if (turned) frame.height to frame.width else frame.width to frame.height
        reader.process(InputImage.fromMediaImage(image, frame.imageInfo.rotationDegrees))
            .addOnSuccessListener { pose -> follow(points(pose, width, height), now / 1000.0) }
            .addOnCompleteListener { frame.close() }
    }

    private fun follow(points: Map<String, PosePoint>, at: Double) {
        val matcher = matcher ?: return
        if (timer != AUTO || busy || choosing || countdown != null || isFinishing) return matcher.reset()
        hintLabel.visibility = View.GONE
        adviceLabel.visibility = View.VISIBLE
        when (val advice = matcher.read(points, at)) {
            is PoseAdvice.Hint -> {
                countLabel.visibility = View.GONE
                adviceLabel.text = advice.text
            }
            is PoseAdvice.Hold -> {
                adviceLabel.text = "Hold still"
                countLabel.text = ceil(advice.left).toInt().toString()
                countLabel.visibility = View.VISIBLE
            }
            is PoseAdvice.Shoot -> {
                countLabel.visibility = View.GONE
                adviceLabel.visibility = View.GONE
                take(3)
            }
        }
    }

    /** The photo, at most MAX_EDGE on its long side, written to the cache for the plugin to read. */
    private fun deliver(bitmap: Bitmap, held: DoubleArray?) {
        val scale = min(1f, MAX_EDGE.toFloat() / max(bitmap.width, bitmap.height))
        val sized = if (scale < 1f) Bitmap.createScaledBitmap(bitmap, (bitmap.width * scale).roundToInt(), (bitmap.height * scale).roundToInt(), true) else bitmap
        val file = File(cacheDir, "lp-camera-${System.currentTimeMillis()}.jpg")
        FileOutputStream(file).use { sized.compress(Bitmap.CompressFormat.JPEG, 90, it) }
        runOnUiThread { finishWith("photo", file.absolutePath, held) }
    }

    private fun finishWith(kind: String, path: String?, held: DoubleArray? = null) {
        setResult(RESULT_OK, Intent().putExtra(RESULT_KIND, kind).apply {
            if (path != null) putExtra(RESULT_PATH, path)
            if (held != null) putExtra(RESULT_HELD, held)
        })
        finish()
    }

    // ---- guide

    private fun loadGuide() {
        intent.getStringExtra(EXTRA_OVERLAY)?.let { overlay ->
            try {
                val bytes = Base64.decode(overlay.substringAfter(","), Base64.DEFAULT)
                outlineView.setImageBitmap(BitmapFactory.decodeByteArray(bytes, 0, bytes.size))
            } catch (_: IllegalArgumentException) {
            }
        }
        val ahead = guideAhead
        guideAhead = null
        setGuide(ahead, intent.getStringExtra(EXTRA_GUIDE))
    }

    /** The last photo: here already, or fetched from its link until it arrives (LP-568). */
    fun setGuide(picture: ByteArray?, address: String?) {
        if (guided || isDestroyed) return
        val bitmap = picture?.let { BitmapFactory.decodeByteArray(it, 0, it.size) }
        if (bitmap != null) return showGuide(bitmap)
        if (address != null && address.startsWith("https://")) guideLoader.execute { fetchGuide(address) }
    }

    /**
     * A gym's connection drops: tried again every two seconds while the camera is open. A refusal
     * (the link ran out) would answer the same again, so it ends there.
     */
    private fun fetchGuide(address: String) {
        while (!isDestroyed && !guideLoader.isShutdown) {
            try {
                val connection = URL(address).openConnection() as HttpURLConnection
                connection.connectTimeout = 10_000
                connection.readTimeout = 20_000
                try {
                    val status = connection.responseCode
                    if (status in 400..499) return
                    val bitmap = if (status == 200) connection.inputStream.use { BitmapFactory.decodeStream(it) } else null
                    if (bitmap != null) return runOnUiThread { if (!guided && !isDestroyed) showGuide(bitmap) }
                } finally {
                    connection.disconnect()
                }
            } catch (_: IOException) {
                // No connection just now: again below.
            }
            try {
                Thread.sleep(2000)
            } catch (_: InterruptedException) {
                return
            }
        }
    }

    private fun showGuide(bitmap: Bitmap) {
        guided = true
        guideView.setImageBitmap(bitmap)
        // The timer was tapped before Auto could be chosen: that was no choice against it.
        timerTouched = false
        // The picture's place on screen is needed, so once it has been laid out.
        previewView.post { if (!isDestroyed) prepareMatcher(bitmap) }
        // The last photo is the guide; the example outline is only for a first photo.
        outlineView.visibility = View.GONE
        hintLabel.text = "Line yourself up with your last photo."
        slider.visibility = View.VISIBLE
    }

    // ---- layout

    private fun dp(value: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).roundToInt()

    private fun pill(text: String, description: String, onClick: () -> Unit) = Button(this).apply {
        this.text = text
        contentDescription = description
        setTextColor(Color.WHITE)
        isAllCaps = false
        textSize = 15f
        minWidth = dp(44)
        minimumWidth = dp(44)
        background = GradientDrawable().apply { cornerRadius = dp(22).toFloat(); setColor(Color.argb(46, 255, 255, 255)) }
        setOnClickListener { onClick() }
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun layout(): View {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.BLACK)
        }
        val top = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(16), dp(28), dp(16), dp(8))
        }
        top.addView(pill("✕", "Close the camera") { finishWith("cancel", null) }, LinearLayout.LayoutParams(dp(44), dp(44)))
        top.addView(TextView(this).apply {
            text = intent.getStringExtra(EXTRA_TITLE) ?: ""
            setTextColor(Color.WHITE)
            textSize = 15f
            gravity = Gravity.CENTER
        }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        top.addView(pill("⟲", "Flip the camera") {
            front = !front
            start()
        }, LinearLayout.LayoutParams(dp(44), dp(44)))
        root.addView(top)

        val stage = FrameLayout(this)
        previewView = PreviewView(this).apply { scaleType = PreviewView.ScaleType.FILL_CENTER }
        stage.addView(previewView, FrameLayout.LayoutParams(-1, -1))
        guideView = ImageView(this).apply {
            scaleType = ImageView.ScaleType.CENTER_CROP
            alpha = intent.getFloatExtra(EXTRA_OPACITY, 0.35f)
        }
        stage.addView(guideView, FrameLayout.LayoutParams(-1, -1))
        outlineView = ImageView(this).apply {
            scaleType = ImageView.ScaleType.FIT_CENTER
            alpha = 0.85f
        }
        stage.addView(outlineView, FrameLayout.LayoutParams(-1, -1))
        hintLabel = TextView(this).apply {
            text = intent.getStringExtra(EXTRA_HINT) ?: ""
            setTextColor(Color.WHITE)
            textSize = 13f
            gravity = Gravity.CENTER
            setShadowLayer(6f, 0f, 0f, Color.BLACK)
        }
        stage.addView(hintLabel, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM).apply { setMargins(dp(16), 0, dp(16), dp(12)) })
        countLabel = TextView(this).apply {
            setTextColor(Color.WHITE)
            textSize = 96f
            gravity = Gravity.CENTER
            visibility = View.GONE
        }
        stage.addView(countLabel, FrameLayout.LayoutParams(-1, -1))
        // Read from two metres away, so large.
        adviceLabel = TextView(this).apply {
            setTextColor(Color.WHITE)
            textSize = 26f
            typeface = android.graphics.Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            setPadding(dp(16), dp(8), dp(16), dp(8))
            background = GradientDrawable().apply { cornerRadius = dp(14).toFloat(); setColor(Color.argb(140, 0, 0, 0)) }
            visibility = View.GONE
        }
        stage.addView(adviceLabel, FrameLayout.LayoutParams(-2, -2, Gravity.TOP or Gravity.CENTER_HORIZONTAL).apply { setMargins(dp(16), dp(16), dp(16), 0) })
        // Tap to focus there; pinch to zoom.
        val pinch = ScaleGestureDetector(this, object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
            override fun onScale(detector: ScaleGestureDetector): Boolean {
                val state = camera?.cameraInfo?.zoomState?.value ?: return false
                val next = (state.zoomRatio * detector.scaleFactor).coerceIn(state.minZoomRatio, min(state.maxZoomRatio, 5f))
                camera?.cameraControl?.setZoomRatio(next)
                return true
            }
        })
        stage.setOnTouchListener { _, event ->
            pinch.onTouchEvent(event)
            if (event.action == MotionEvent.ACTION_UP && !pinch.isInProgress) {
                val point = previewView.meteringPointFactory.createPoint(event.x, event.y)
                camera?.cameraControl?.startFocusAndMetering(FocusMeteringAction.Builder(point).build())
            }
            true
        }
        root.addView(stage, LinearLayout.LayoutParams(-1, 0, 1f))

        slider = SeekBar(this).apply {
            max = 70
            progress = (intent.getFloatExtra(EXTRA_OPACITY, 0.35f) * 100).roundToInt()
            visibility = View.GONE
            contentDescription = "How strongly the last photo shows"
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(bar: SeekBar?, value: Int, fromUser: Boolean) {
                    guideView.alpha = value / 100f
                }
                override fun onStartTrackingTouch(bar: SeekBar?) {}
                override fun onStopTrackingTouch(bar: SeekBar?) {}
            })
        }
        root.addView(slider, LinearLayout.LayoutParams(-1, -2).apply { setMargins(dp(24), dp(10), dp(24), 0) })

        val bottom = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(24), dp(12), dp(24), dp(28))
        }
        bottom.addView(pill("▣", "Choose from your photos") {
            choosing = true
            pickMedia.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
        }, LinearLayout.LayoutParams(dp(44), dp(44)))
        bottom.addView(View(this), LinearLayout.LayoutParams(0, 1, 1f))
        shutter = View(this).apply {
            contentDescription = "Take the photo"
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(Color.argb(77, 255, 255, 255))
                setStroke(dp(5), Color.WHITE)
            }
            setOnClickListener { shoot() }
        }
        bottom.addView(shutter, LinearLayout.LayoutParams(dp(68), dp(68)))
        bottom.addView(View(this), LinearLayout.LayoutParams(0, 1, 1f))
        timerButton = pill(timerText(), "Timer") {
            timerTouched = true
            timer = when (timer) {
                AUTO -> 3
                3 -> 10
                10 -> 0
                else -> if (matcher != null) AUTO else 3
            }
            matcher?.reset()
            adviceLabel.visibility = View.GONE
            hintLabel.visibility = View.VISIBLE
            if (countdown == null) countLabel.visibility = View.GONE
            timerButton.text = timerText()
        }
        bottom.addView(timerButton, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, dp(44)))
        root.addView(bottom)
        return root
    }

    private fun timerText() = if (timer == AUTO) "⏱ Auto" else if (timer == 0) "⏱ Off" else "⏱ ${timer}s"
}
