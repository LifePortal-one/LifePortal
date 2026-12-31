import AVFoundation
import AVKit
import Capacitor
import CoreMotion
import PhotosUI
import UIKit
import UniformTypeIdentifiers
import Vision

/// LP-179: the progress-photo camera, native. The web camera grabbed a frame from a video stream
/// (about video quality, no focus or exposure for a still); this takes a real photo with the
/// phone's own processing, focuses where tapped, zooms with a pinch, and takes the shot from the
/// volume buttons and, on iPhone 16 and later, the Camera Control (iOS sends those to an app only
/// while its own capture session runs). The web still decides what shows: the angle's name and
/// hint, the last photo as a guide or the example outline, and the timer.
///
/// LP-501: with a last photo to match, the timer starts on Auto: the camera reads the body's position
/// a few times a second (Vision, on the phone), says what to change, and takes three photos once the
/// person stands the same way and holds still, keeping the sharpest. How the phone was held goes back
/// with the photo as `camera`, so two photos can be lined up later.
///
/// `capture(options)` resolves with `{result: "photo", dataUrl, camera?}` (a JPEG, at most 2400 px on its
/// long edge, never mirrored), `{result: "cancel"}` or `{result: "denied"}`. A photo chosen from
/// the library in the camera comes back the same way. Registered by
/// `MainViewController.capacitorDidLoad()`.
@objc(LpCameraPlugin)
public class LpCameraPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "LpCameraPlugin"
    public let jsName = "LpCamera"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "capture", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pickPhotos", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setGuide", returnType: CAPPluginReturnPromise),
    ]

    private var picker: LpPhotoPicker?
    private weak var camera: LpCameraViewController?

    /// LP-568: the last photo for a camera that opened before the page knew it (`guide`, a data URL,
    /// or `guideUrl`, its link). Nothing happens when the camera is closed again.
    @objc func setGuide(_ call: CAPPluginCall) {
        let guide = call.getString("guide")
        let address = call.getString("guideUrl")
        DispatchQueue.main.async {
            self.camera?.setGuide(guide, address)
            call.resolve()
        }
    }

    /// LP-180: the photo library straight away (PHPicker: no permission, no "Take Photo / Choose
    /// Files" menu), for the camera's glass library button. `{photos: [dataUrl]}`, JPEG, at most
    /// 2400 px on the long edge; none when the person cancels.
    @objc func pickPhotos(_ call: CAPPluginCall) {
        let limit = max(1, min(call.getInt("limit") ?? 1, 16))
        let videos = call.getBool("videos") ?? false
        DispatchQueue.main.async {
            var configuration = PHPickerConfiguration()
            configuration.filter = videos ? .any(of: [.images, .videos]) : .images
            configuration.selectionLimit = limit
            // The original file for a video, not a re-encoded copy.
            configuration.preferredAssetRepresentationMode = .current
            let controller = PHPickerViewController(configuration: configuration)
            let picker = LpPhotoPicker { items in
                call.resolve(["photos": items.compactMap { $0["dataUrl"] }, "items": items])
                self.picker = nil
            }
            self.picker = picker
            controller.delegate = picker
            self.bridge?.viewController?.present(controller, animated: true)
        }
    }

    @objc func capture(_ call: CAPPluginCall) {
        let options = LpCameraOptions(
            title: call.getString("title") ?? "",
            hint: call.getString("hint") ?? "",
            guideUrl: call.getString("guideUrl"),
            guide: call.getString("guide"),
            overlay: call.getString("overlay"),
            front: (call.getString("facing") ?? "user") == "user",
            timer: call.getInt("timer") ?? 3,
            guideOpacity: CGFloat(call.getFloat("guideOpacity") ?? 0.35),
            auto: call.getBool("auto") ?? false,
            pose: call.getString("pose") ?? "front"
        )
        AVCaptureDevice.requestAccess(for: .video) { granted in
            DispatchQueue.main.async {
                guard granted else {
                    call.resolve(["result": "denied"])
                    return
                }
                let controller = LpCameraViewController(options: options) { result in call.resolve(result) }
                controller.modalPresentationStyle = .fullScreen
                self.camera = controller
                self.bridge?.viewController?.present(controller, animated: true)
            }
        }
    }
}

struct LpCameraOptions {
    let title: String
    let hint: String
    let guideUrl: String?
    /// LP-568: the last photo itself (a data URL), when the page had fetched it ahead.
    let guide: String?
    let overlay: String?
    var front: Bool
    var timer: Int
    var guideOpacity: CGFloat
    /// LP-501: offer Auto, when the last photo shows enough of the body.
    var auto: Bool
    /// Which way the person faces: "front", "back" or "side".
    var pose: String
}

/// The timer's Auto, beside its seconds (0: off).
private let autoTimer = -1

/// Longest edge of the photo handed back: plenty for a progress photo, small enough for the bridge.
private let maxEdge: CGFloat = 2400

final class LpCameraViewController: UIViewController, AVCapturePhotoCaptureDelegate, AVCaptureVideoDataOutputSampleBufferDelegate, PHPickerViewControllerDelegate {
    private var options: LpCameraOptions
    private let completion: ([String: Any]) -> Void
    private var finished = false

    private let session = AVCaptureSession()
    private let sessionQueue = DispatchQueue(label: "one.lifeportal.camera")
    private let photoOutput = AVCapturePhotoOutput()
    private var input: AVCaptureDeviceInput?
    private lazy var preview = AVCaptureVideoPreviewLayer(session: session)

    private let previewView = UIView()
    private let guideView = UIImageView()
    private let outlineView = UIImageView()
    private let countLabel = UILabel()
    private let hintLabel = UILabel()
    private let shutter = UIButton(type: .custom)
    private let timerButton = UIButton(type: .system)
    private let slider = UISlider()
    private var counting: Timer?

    // LP-501: Auto. `matcher`, `stage` and `lastLook` belong to `poseQueue`; the rest to the main thread.
    private let videoOutput = AVCaptureVideoDataOutput()
    private let poseQueue = DispatchQueue(label: "one.lifeportal.camera.pose")
    private var matcher: LpPoseMatcher?
    private var stage = CGSize.zero
    private var lastLook: TimeInterval = 0
    private var guideImage: CGImage?
    private var canAuto = false
    private var timerTouched = false
    private var taking = false
    private var burstLeft = 0
    private var best: (image: UIImage, sharpness: Double)?
    private let adviceLabel = UILabel()
    private let motion = CMMotionManager()
    private var held: [String: Any]?
    private var startZoom: CGFloat = 1

    init(options: LpCameraOptions, completion: @escaping ([String: Any]) -> Void) {
        self.options = options
        self.completion = completion
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override var prefersStatusBarHidden: Bool { true }
    // LP-209: upright on a phone; an iPad keeps whatever way it is held (it may share the screen).
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { UIDevice.current.userInterfaceIdiom == .pad ? .all : .portrait }
    /// LP-209: how the picture is turned to match the screen; read on the main thread.
    private var rotation: CGFloat = 90
    private var measured = CGSize.zero

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        layout()
        loadGuide()
        sessionQueue.async { self.configure(front: self.options.front) }
        if motion.isDeviceMotionAvailable {
            motion.deviceMotionUpdateInterval = 0.05
            motion.startDeviceMotionUpdates()
        }
        // The volume buttons and the Camera Control take the photo while this camera runs.
        if #available(iOS 17.2, *) {
            let interaction = AVCaptureEventInteraction { [weak self] event in
                if event.phase == .ended { self?.shoot() }
            }
            view.addInteraction(interaction)
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        preview.frame = previewView.bounds
        let angle = LpCameraRotation.angle(in: view)
        LpCameraRotation.apply(angle, to: preview.connection)
        if previewView.bounds.size != measured {
            measured = previewView.bounds.size
            prepareMatcher()
        }
        guard angle != rotation else { return }
        rotation = angle
        sessionQueue.async {
            LpCameraRotation.apply(angle, to: self.photoOutput.connection(with: .video))
            LpCameraRotation.apply(angle, to: self.videoOutput.connection(with: .video))
        }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        // Nobody touches the phone while they stand in front of it.
        UIApplication.shared.isIdleTimerDisabled = true
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        counting?.invalidate()
        UIApplication.shared.isIdleTimerDisabled = false
        motion.stopDeviceMotionUpdates()
        sessionQueue.async { if self.session.isRunning { self.session.stopRunning() } }
    }

    // MARK: Camera

    private func configure(front: Bool) {
        session.beginConfiguration()
        session.sessionPreset = .photo
        if let current = input { session.removeInput(current) }
        let position: AVCaptureDevice.Position = front ? .front : .back
        let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: position)
        if let device, let added = try? AVCaptureDeviceInput(device: device), session.canAddInput(added) {
            session.addInput(added)
            input = added
        }
        if !session.outputs.contains(photoOutput), session.canAddOutput(photoOutput) {
            session.addOutput(photoOutput)
            photoOutput.maxPhotoQualityPrioritization = .quality
        }
        if options.auto, !session.outputs.contains(videoOutput), session.canAddOutput(videoOutput) {
            videoOutput.alwaysDiscardsLateVideoFrames = true
            videoOutput.setSampleBufferDelegate(self, queue: poseQueue)
            session.addOutput(videoOutput)
        }
        for output in [photoOutput, videoOutput] as [AVCaptureOutput] {
            guard let connection = output.connection(with: .video) else { continue }
            // The camera's own picture, as the person is seen by others: never mirrored.
            if connection.isVideoMirroringSupported {
                connection.automaticallyAdjustsVideoMirroring = false
                connection.isVideoMirrored = false
            }
            LpCameraRotation.apply(rotation, to: connection)
        }
        session.commitConfiguration()
        if !session.isRunning { session.startRunning() }
        DispatchQueue.main.async {
            // The last photo guides the same way the preview is shown: mirrored for the front camera.
            self.guideView.transform = front ? CGAffineTransform(scaleX: -1, y: 1) : .identity
        }
    }

    @objc private func flip() {
        options.front.toggle()
        poseQueue.async { self.matcher?.reset() }
        let front = options.front
        sessionQueue.async { self.configure(front: front) }
    }

    @objc private func focus(_ gesture: UITapGestureRecognizer) {
        let point = preview.captureDevicePointConverted(fromLayerPoint: gesture.location(in: previewView))
        sessionQueue.async {
            guard let device = self.input?.device, (try? device.lockForConfiguration()) != nil else { return }
            if device.isFocusPointOfInterestSupported {
                device.focusPointOfInterest = point
                device.focusMode = .autoFocus
            }
            if device.isExposurePointOfInterestSupported {
                device.exposurePointOfInterest = point
                device.exposureMode = .autoExpose
            }
            device.unlockForConfiguration()
        }
    }

    @objc private func zoom(_ gesture: UIPinchGestureRecognizer) {
        guard let device = input?.device else { return }
        if gesture.state == .began { startZoom = device.videoZoomFactor }
        let factor = min(max(startZoom * gesture.scale, 1), min(device.activeFormat.videoMaxZoomFactor, 5))
        sessionQueue.async {
            guard (try? device.lockForConfiguration()) != nil else { return }
            device.videoZoomFactor = factor
            device.unlockForConfiguration()
        }
    }

    // MARK: Taking the photo

    @objc private func shoot() {
        guard counting == nil, !finished, !taking else { return }
        if options.timer == 0 { return take() }
        // On Auto the button is for when the pose is not found: three seconds to step back.
        var left = options.timer == autoTimer ? 3 : options.timer
        adviceLabel.isHidden = true
        countLabel.text = "\(left)"
        countLabel.isHidden = false
        shutter.isEnabled = false
        counting = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] timer in
            guard let self else { return timer.invalidate() }
            left -= 1
            if left <= 0 {
                timer.invalidate()
                self.counting = nil
                self.countLabel.isHidden = true
                self.take()
            } else {
                self.countLabel.text = "\(left)"
            }
        }
    }

    /// `burst` photos one after another, of which the sharpest is kept.
    private func take(burst: Int = 1) {
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        shutter.isEnabled = false
        taking = true
        burstLeft = burst
        best = nil
        held = howHeld()
        capture(quick: burst > 1)
    }

    private func capture(quick: Bool) {
        let settings = AVCapturePhotoSettings(format: [AVVideoCodecKey: AVVideoCodecType.jpeg])
        settings.photoQualityPrioritization = quick ? .balanced : .quality
        sessionQueue.async { self.photoOutput.capturePhoto(with: settings, delegate: self) }
    }

    /// LP-501: which way is down in the photo (x right, y down, z into the scene) and the lens's focal
    /// length as a part of the photo's longer edge. An iPad may be held any way up, so it says nothing.
    private func howHeld() -> [String: Any]? {
        guard UIDevice.current.userInterfaceIdiom == .phone, let gravity = motion.deviceMotion?.gravity, let device = input?.device else { return nil }
        let view = Double(device.activeFormat.videoFieldOfView) * .pi / 180
        guard view > 0.2, view < 3 else { return nil }
        let focal = 0.5 / tan(view / 2) * Double(device.videoZoomFactor)
        // The front camera looks the other way: its right is the phone's left.
        let down = options.front ? [-gravity.x, -gravity.y, gravity.z] : [gravity.x, -gravity.y, -gravity.z]
        return ["down": down, "focal": focal]
    }

    func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto, error: Error?) {
        let image = error == nil ? photo.fileDataRepresentation().flatMap { UIImage(data: $0) } : nil
        let sharpness = image.map(LpSharpness.of) ?? 0
        DispatchQueue.main.async {
            if let image, self.best == nil || sharpness > self.best!.sharpness { self.best = (image, sharpness) }
            self.burstLeft -= 1
            if self.burstLeft > 0 { return self.capture(quick: true) }
            guard let best = self.best else {
                self.taking = false
                self.shutter.isEnabled = true
                return
            }
            self.best = nil
            let held = self.held
            self.sessionQueue.async { self.hand(best.image, held: held) }
        }
    }

    /// The photo as a JPEG data URL, upright, at most `maxEdge` on its long side.
    private func hand(_ image: UIImage, held: [String: Any]? = nil) {
        let size = image.size
        let scale = min(1, maxEdge / max(size.width, size.height))
        let target = CGSize(width: (size.width * scale).rounded(), height: (size.height * scale).rounded())
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let drawn = UIGraphicsImageRenderer(size: target, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: target)) }
        guard let jpeg = drawn.jpegData(compressionQuality: 0.9) else { return }
        var answer: [String: Any] = ["result": "photo", "dataUrl": "data:image/jpeg;base64,\(jpeg.base64EncodedString())"]
        if let held { answer["camera"] = held }
        finish(answer)
    }

    private func finish(_ result: [String: Any]) {
        DispatchQueue.main.async {
            guard !self.finished else { return }
            self.finished = true
            self.counting?.invalidate()
            self.dismiss(animated: true) { self.completion(result) }
        }
    }

    @objc private func close() { finish(["result": "cancel"]) }

    // MARK: Library

    @objc private func library() {
        var configuration = PHPickerConfiguration()
        configuration.filter = .images
        configuration.selectionLimit = 1
        let picker = PHPickerViewController(configuration: configuration)
        picker.delegate = self
        present(picker, animated: true)
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard let provider = results.first?.itemProvider, provider.canLoadObject(ofClass: UIImage.self) else { return }
        provider.loadObject(ofClass: UIImage.self) { [weak self] object, _ in
            guard let image = object as? UIImage else { return }
            self?.hand(image)
        }
    }

    // MARK: Guide

    private func loadGuide() {
        if let overlay = options.overlay, let data = Data(base64Encoded: overlay.components(separatedBy: ",").last ?? "") {
            outlineView.image = UIImage(data: data)
        }
        setGuide(options.guide, options.guideUrl)
    }

    /// The last photo: here already, or fetched from its link until it arrives (LP-568).
    func setGuide(_ picture: String?, _ address: String?) {
        guard guideImage == nil else { return }
        if let picture, let data = Data(base64Encoded: picture.components(separatedBy: ",").last ?? ""), let image = UIImage(data: data) {
            return showGuide(image)
        }
        if let address, let url = URL(string: address), url.scheme == "https" { fetchGuide(url) }
    }

    /// A gym's connection drops: tried again every two seconds while the camera is open. A refusal
    /// (the link ran out) would answer the same again, so it ends there.
    private func fetchGuide(_ url: URL) {
        URLSession.shared.dataTask(with: URLRequest(url: url, timeoutInterval: 20)) { [weak self] data, response, _ in
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            let image = status == 200 ? data.flatMap { UIImage(data: $0) } : nil
            DispatchQueue.main.async {
                guard let self, !self.finished, self.guideImage == nil else { return }
                if let image { return self.showGuide(image) }
                if (400..<500).contains(status) { return }
                DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
                    guard let self, !self.finished, self.guideImage == nil else { return }
                    self.fetchGuide(url)
                }
            }
        }.resume()
    }

    private func showGuide(_ image: UIImage) {
        guideView.image = image
        guideImage = image.cgImage
        // The timer was tapped before Auto could be chosen: that was no choice against it.
        timerTouched = false
        prepareMatcher()
        // The last photo is the guide; the example outline is only for a first photo.
        outlineView.isHidden = true
        hintLabel.text = "Line yourself up with your last photo."
        slider.isHidden = false
    }

    @objc private func guideStrength() { guideView.alpha = CGFloat(slider.value) }

    @objc private func cycleTimer() {
        timerTouched = true
        switch options.timer {
        case autoTimer: options.timer = 3
        case 3: options.timer = 10
        case 10: options.timer = 0
        default: options.timer = canAuto ? autoTimer : 3
        }
        adviceLabel.isHidden = true
        if counting == nil { countLabel.isHidden = true }
        poseQueue.async { self.matcher?.reset() }
        updateTimerButton()
    }

    // MARK: Auto (LP-501)

    /// Finds the body in the last photo, where it lies on screen. Auto is offered only if it can.
    private func prepareMatcher() {
        guard options.auto, let guideImage, measured.width > 0, measured.height > 0 else { return }
        let size = measured
        let facing = options.pose
        poseQueue.async {
            self.stage = size
            let points = LpCameraViewController.body(VNImageRequestHandler(cgImage: guideImage, orientation: .up), CGSize(width: guideImage.width, height: guideImage.height), size)
            self.matcher = LpPoseMatcher(guide: points, facing: facing)
            let found = self.matcher != nil
            DispatchQueue.main.async {
                self.canAuto = found
                if found, !self.timerTouched, self.counting == nil { self.options.timer = autoTimer }
                if !found, self.options.timer == autoTimer { self.options.timer = 3 }
                self.updateTimerButton()
            }
        }
    }

    private static let joints: [(String, VNHumanBodyPoseObservation.JointName)] = [
        ("nose", .nose),
        ("leftShoulder", .leftShoulder), ("rightShoulder", .rightShoulder),
        ("leftElbow", .leftElbow), ("rightElbow", .rightElbow),
        ("leftWrist", .leftWrist), ("rightWrist", .rightWrist),
        ("leftHip", .leftHip), ("rightHip", .rightHip),
        ("leftKnee", .leftKnee), ("rightKnee", .rightKnee),
        ("leftAnkle", .leftAnkle), ("rightAnkle", .rightAnkle),
    ]

    /// The joints of the biggest person in a picture that fills `stage`, in heights of the stage.
    private static func body(_ handler: VNImageRequestHandler, _ picture: CGSize, _ stage: CGSize) -> [String: LpPosePoint] {
        let request = VNDetectHumanBodyPoseRequest()
        guard stage.height > 0, (try? handler.perform([request])) != nil else { return [:] }
        let scale = max(stage.width / picture.width, stage.height / picture.height)
        let people = (request.results ?? []).map { person -> [String: LpPosePoint] in
            var points: [String: LpPosePoint] = [:]
            for (name, joint) in joints {
                guard let point = try? person.recognizedPoint(joint), point.confidence > 0.3 else { continue }
                // Vision counts from the bottom left.
                let x = (point.location.x - 0.5) * picture.width * scale + stage.width / 2
                let y = (0.5 - point.location.y) * picture.height * scale + stage.height / 2
                points[name] = LpPosePoint(x: Double(x / stage.height), y: Double(y / stage.height))
            }
            return points
        }
        let tall = { (points: [String: LpPosePoint]) -> Double in (points.values.map { $0.y }.max() ?? 0) - (points.values.map { $0.y }.min() ?? 0) }
        return people.max { tall($0) < tall($1) } ?? [:]
    }

    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        let now = ProcessInfo.processInfo.systemUptime
        guard now - lastLook > 0.15, matcher != nil, let buffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        lastLook = now
        let size = CGSize(width: CVPixelBufferGetWidth(buffer), height: CVPixelBufferGetHeight(buffer))
        let points = LpCameraViewController.body(VNImageRequestHandler(cvPixelBuffer: buffer, orientation: .up), size, stage)
        guard let advice = matcher?.read(points, at: now) else { return }
        DispatchQueue.main.async { self.follow(advice) }
    }

    private func follow(_ advice: LpPoseAdvice) {
        // A look at the live picture while the library is open, or after a tap on the button, is not one to act on.
        guard options.timer == autoTimer, counting == nil, !taking, !finished, presentedViewController == nil else {
            poseQueue.async { self.matcher?.reset() }
            return
        }
        hintLabel.isHidden = true
        adviceLabel.isHidden = false
        switch advice {
        case .hint(let text):
            countLabel.isHidden = true
            adviceLabel.text = "  \(text)  "
        case .hold(let left):
            adviceLabel.text = "  Hold still  "
            countLabel.text = "\(Int(left.rounded(.up)))"
            countLabel.isHidden = false
        case .shoot:
            countLabel.isHidden = true
            adviceLabel.isHidden = true
            take(burst: 3)
        }
    }

    private func updateTimerButton() {
        let auto = options.timer == autoTimer
        timerButton.setTitle(auto ? " Auto" : options.timer == 0 ? " Off" : " \(options.timer)s", for: .normal)
        timerButton.accessibilityLabel = auto ? "Automatic: takes the photo when you match your last one" : options.timer == 0 ? "Timer off" : "Timer \(options.timer) seconds"
        hintLabel.isHidden = false
    }

    // MARK: Layout

    private func roundButton(_ symbol: String, _ label: String, _ action: Selector) -> UIButton {
        let button = UIButton(type: .system)
        button.setImage(UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 18, weight: .semibold)), for: .normal)
        button.tintColor = .white
        button.backgroundColor = UIColor.white.withAlphaComponent(0.18)
        button.layer.cornerRadius = 22
        button.accessibilityLabel = label
        button.addTarget(self, action: action, for: .touchUpInside)
        button.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([button.widthAnchor.constraint(equalToConstant: 44), button.heightAnchor.constraint(equalToConstant: 44)])
        return button
    }

    private func layout() {
        previewView.translatesAutoresizingMaskIntoConstraints = false
        previewView.clipsToBounds = true
        preview.videoGravity = .resizeAspectFill
        previewView.layer.addSublayer(preview)
        previewView.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(focus(_:))))
        previewView.addGestureRecognizer(UIPinchGestureRecognizer(target: self, action: #selector(zoom(_:))))
        view.addSubview(previewView)

        for overlay in [guideView, outlineView] {
            overlay.translatesAutoresizingMaskIntoConstraints = false
            overlay.isUserInteractionEnabled = false
            previewView.addSubview(overlay)
            NSLayoutConstraint.activate([
                overlay.leadingAnchor.constraint(equalTo: previewView.leadingAnchor),
                overlay.trailingAnchor.constraint(equalTo: previewView.trailingAnchor),
                overlay.topAnchor.constraint(equalTo: previewView.topAnchor),
                overlay.bottomAnchor.constraint(equalTo: previewView.bottomAnchor),
            ])
        }
        guideView.contentMode = .scaleAspectFill
        guideView.clipsToBounds = true
        guideView.alpha = options.guideOpacity
        outlineView.contentMode = .scaleAspectFit
        outlineView.alpha = 0.85

        let closeButton = roundButton("xmark", "Close the camera", #selector(close))
        let flipButton = roundButton("arrow.triangle.2.circlepath.camera", "Flip the camera", #selector(flip))
        let title = UILabel()
        title.text = options.title
        title.textColor = .white
        title.font = .systemFont(ofSize: 15, weight: .semibold)
        title.textAlignment = .center
        let top = UIStackView(arrangedSubviews: [closeButton, title, flipButton])
        top.axis = .horizontal
        top.alignment = .center
        top.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(top)

        hintLabel.text = options.hint
        hintLabel.textColor = UIColor.white.withAlphaComponent(0.9)
        hintLabel.font = .systemFont(ofSize: 13)
        hintLabel.numberOfLines = 2
        hintLabel.textAlignment = .center
        hintLabel.layer.shadowColor = UIColor.black.cgColor
        hintLabel.layer.shadowOpacity = 0.6
        hintLabel.layer.shadowRadius = 3
        hintLabel.layer.shadowOffset = .zero
        hintLabel.translatesAutoresizingMaskIntoConstraints = false
        previewView.addSubview(hintLabel)

        // Read from two metres away, so large.
        adviceLabel.isHidden = true
        adviceLabel.textColor = .white
        adviceLabel.font = .systemFont(ofSize: 26, weight: .bold)
        adviceLabel.numberOfLines = 2
        adviceLabel.textAlignment = .center
        adviceLabel.backgroundColor = UIColor.black.withAlphaComponent(0.55)
        adviceLabel.layer.cornerRadius = 14
        adviceLabel.clipsToBounds = true
        adviceLabel.translatesAutoresizingMaskIntoConstraints = false
        previewView.addSubview(adviceLabel)

        countLabel.isHidden = true
        countLabel.textColor = .white
        countLabel.font = .systemFont(ofSize: 110, weight: .bold)
        countLabel.textAlignment = .center
        countLabel.translatesAutoresizingMaskIntoConstraints = false
        previewView.addSubview(countLabel)

        slider.minimumValue = 0
        slider.maximumValue = 0.7
        slider.value = Float(options.guideOpacity)
        slider.isHidden = true
        slider.minimumTrackTintColor = .white
        slider.accessibilityLabel = "How strongly the last photo shows"
        slider.addTarget(self, action: #selector(guideStrength), for: .valueChanged)
        slider.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(slider)

        let libraryButton = roundButton("photo.on.rectangle", "Choose from your photos", #selector(library))
        shutter.translatesAutoresizingMaskIntoConstraints = false
        shutter.backgroundColor = UIColor.white.withAlphaComponent(0.3)
        shutter.layer.cornerRadius = 34
        shutter.layer.borderWidth = 5
        shutter.layer.borderColor = UIColor.white.cgColor
        shutter.accessibilityLabel = "Take the photo"
        shutter.addTarget(self, action: #selector(shoot), for: .touchUpInside)
        timerButton.setImage(UIImage(systemName: "timer"), for: .normal)
        timerButton.tintColor = .white
        timerButton.titleLabel?.font = .systemFont(ofSize: 13, weight: .semibold)
        timerButton.backgroundColor = UIColor.white.withAlphaComponent(0.18)
        timerButton.layer.cornerRadius = 22
        timerButton.contentEdgeInsets = UIEdgeInsets(top: 0, left: 12, bottom: 0, right: 12)
        timerButton.addTarget(self, action: #selector(cycleTimer), for: .touchUpInside)
        timerButton.translatesAutoresizingMaskIntoConstraints = false
        updateTimerButton()
        let bottom = UIStackView(arrangedSubviews: [libraryButton, shutter, timerButton])
        bottom.axis = .horizontal
        bottom.alignment = .center
        bottom.distribution = .equalCentering
        bottom.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(bottom)

        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            top.topAnchor.constraint(equalTo: safe.topAnchor, constant: 8),
            top.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 16),
            top.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -16),
            previewView.topAnchor.constraint(equalTo: top.bottomAnchor, constant: 8),
            previewView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            previewView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            previewView.bottomAnchor.constraint(equalTo: slider.topAnchor, constant: -10),
            hintLabel.leadingAnchor.constraint(equalTo: previewView.leadingAnchor, constant: 16),
            hintLabel.trailingAnchor.constraint(equalTo: previewView.trailingAnchor, constant: -16),
            hintLabel.bottomAnchor.constraint(equalTo: previewView.bottomAnchor, constant: -12),
            adviceLabel.topAnchor.constraint(equalTo: previewView.topAnchor, constant: 16),
            adviceLabel.centerXAnchor.constraint(equalTo: previewView.centerXAnchor),
            adviceLabel.widthAnchor.constraint(lessThanOrEqualTo: previewView.widthAnchor, constant: -32),
            adviceLabel.heightAnchor.constraint(greaterThanOrEqualToConstant: 48),
            countLabel.centerXAnchor.constraint(equalTo: previewView.centerXAnchor),
            countLabel.centerYAnchor.constraint(equalTo: previewView.centerYAnchor),
            slider.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 24),
            slider.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -24),
            slider.bottomAnchor.constraint(equalTo: bottom.topAnchor, constant: -12),
            bottom.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 24),
            bottom.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -24),
            bottom.bottomAnchor.constraint(equalTo: safe.bottomAnchor, constant: -12),
            shutter.widthAnchor.constraint(equalToConstant: 68),
            shutter.heightAnchor.constraint(equalToConstant: 68),
            timerButton.heightAnchor.constraint(equalToConstant: 44),
        ])
    }
}

/// LP-501: how sharp a photo is, only to choose between photos of the same moment: how much
/// neighbouring pixels differ in a small grey copy (the variance of its Laplacian).
enum LpSharpness {
    static func of(_ image: UIImage) -> Double {
        let (width, height) = (480, 640)
        var grey = [UInt8](repeating: 0, count: width * height)
        let drawn = grey.withUnsafeMutableBytes { bytes -> Bool in
            guard let context = CGContext(data: bytes.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue), let picture = image.cgImage else { return false }
            context.interpolationQuality = .medium
            context.draw(picture, in: CGRect(x: 0, y: 0, width: width, height: height))
            return true
        }
        guard drawn else { return 0 }
        var sum = 0.0
        var squares = 0.0
        for y in 1..<(height - 1) {
            for x in 1..<(width - 1) {
                let at = y * width + x
                let value = Double(4 * Int(grey[at]) - Int(grey[at - 1]) - Int(grey[at + 1]) - Int(grey[at - width]) - Int(grey[at + width]))
                sum += value
                squares += value * value
            }
        }
        let count = Double((width - 2) * (height - 2))
        return squares / count - (sum / count) * (sum / count)
    }
}

/// LP-180: collects the chosen photos as JPEG data URLs and (LP-181) videos as files the page reads
/// through Capacitor's file address (too large to send over the bridge as text), in the order
/// picked. A video is copied out of the picker's temporary file, which is gone after the callback.
final class LpPhotoPicker: NSObject, PHPickerViewControllerDelegate {
    private let done: ([[String: String]]) -> Void

    init(done: @escaping ([[String: String]]) -> Void) {
        self.done = done
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        if results.isEmpty { return done([]) }
        LpPhotoPicker.clearOldVideos()
        var items = [[String: String]?](repeating: nil, count: results.count)
        let lock = NSLock()
        let group = DispatchGroup()
        for (index, result) in results.enumerated() {
            let provider = result.itemProvider
            group.enter()
            let store: ([String: String]?) -> Void = { item in
                lock.lock()
                items[index] = item
                lock.unlock()
                group.leave()
            }
            if provider.hasItemConformingToTypeIdentifier(UTType.movie.identifier) {
                provider.loadFileRepresentation(forTypeIdentifier: UTType.movie.identifier) { url, _ in
                    guard let url else { return store(nil) }
                    let ext = url.pathExtension.isEmpty ? "mov" : url.pathExtension.lowercased()
                    let copy = FileManager.default.temporaryDirectory.appendingPathComponent("lp-picked-\(UUID().uuidString).\(ext)")
                    do {
                        try FileManager.default.copyItem(at: url, to: copy)
                        store(["kind": "video", "path": copy.absoluteString, "type": ext == "mp4" || ext == "m4v" ? "video/mp4" : "video/quicktime"])
                    } catch {
                        store(nil)
                    }
                }
            } else if provider.canLoadObject(ofClass: UIImage.self) {
                provider.loadObject(ofClass: UIImage.self) { object, _ in
                    let encoded = (object as? UIImage).flatMap(LpPhotoPicker.jpeg)
                    store(encoded.map { ["kind": "image", "dataUrl": $0] })
                }
            } else {
                store(nil)
            }
        }
        group.notify(queue: .main) { self.done(items.compactMap { $0 }) }
    }

    /// Videos handed to the page earlier: read by now, so not kept.
    private static func clearOldVideos() {
        let folder = FileManager.default.temporaryDirectory
        let names = (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []
        for name in names where name.hasPrefix("lp-picked-") {
            try? FileManager.default.removeItem(at: folder.appendingPathComponent(name))
        }
    }

    static func jpeg(_ image: UIImage) -> String? {
        let size = image.size
        let scale = min(1, maxEdge / max(size.width, size.height))
        let target = CGSize(width: (size.width * scale).rounded(), height: (size.height * scale).rounded())
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let drawn = UIGraphicsImageRenderer(size: target, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: target)) }
        guard let data = drawn.jpegData(compressionQuality: 0.9) else { return nil }
        return "data:image/jpeg;base64,\(data.base64EncodedString())"
    }
}
