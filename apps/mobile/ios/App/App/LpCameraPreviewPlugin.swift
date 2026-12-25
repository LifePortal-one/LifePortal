import AVFoundation
import AVKit
import Capacitor
import UIKit
import Vision

/// LP-182: the phone's camera *behind* the web page, for the app's own camera screens (the food
/// camera first). The page stays in charge of everything drawn (buttons, the scan frame, sheets)
/// and cuts a transparent window where the camera shows; this places the camera's live picture
/// there (`start`/`setRect`, CSS pixels, which are points in the web view), takes full-quality
/// photos (`takePhoto`), reads retail barcodes from the live picture with Vision (`barcode`
/// events), focuses where tapped (`focus`), and turns the volume buttons and the Camera Control
/// into `shutter` events (iOS sends them to an app running its own capture session).
///
/// Registered by `MainViewController.capacitorDidLoad()`.
@objc(LpCameraPreviewPlugin)
public class LpCameraPreviewPlugin: CAPPlugin, CAPBridgedPlugin, AVCaptureVideoDataOutputSampleBufferDelegate, AVCaptureFileOutputRecordingDelegate {
    public let identifier = "LpCameraPreviewPlugin"
    public let jsName = "LpCameraPreview"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setRect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setVisible", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "takePhoto", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "focus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "flip", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startRecording", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopRecording", returnType: CAPPluginReturnPromise),
    ]

    // LP-183: the post camera records video (hold the shutter) and mirrors front photos as seen.
    private let movieOutput = AVCaptureMovieFileOutput()
    private var audioInput: AVCaptureDeviceInput?
    private var video = false
    private var mirrorFront = false
    private var front = false
    private var stopping: CAPPluginCall?
    /// How the last recording ended when the page had not asked yet: a file, or why there is none.
    private var finished: Result<[String: Any], Error>?
    private var recordingTo: URL?

    private let session = AVCaptureSession()
    private let sessionQueue = DispatchQueue(label: "one.lifeportal.preview")
    private let frameQueue = DispatchQueue(label: "one.lifeportal.preview.frames", qos: .userInitiated)
    private let photoOutput = AVCapturePhotoOutput()
    private let frames = AVCaptureVideoDataOutput()
    private var input: AVCaptureDeviceInput?
    private var container: UIView?
    private var layer: AVCaptureVideoPreviewLayer?
    private var interaction: UIInteraction?
    private var webBackground: UIColor?
    private var readBarcodes = false
    private var lastRead = Date.distantPast
    /// LP-209: how the picture is turned to match the screen; read on the main thread, used on the session queue.
    private var rotation: CGFloat = 90
    private var photoDelegate: LpPreviewPhotoDelegate?

    // MARK: Lifecycle

    @objc func start(_ call: CAPPluginCall) {
        let rect = Self.rect(call)
        let front = (call.getString("facing") ?? "back") == "front"
        readBarcodes = call.getBool("barcodes") ?? false
        video = call.getBool("video") ?? false
        mirrorFront = call.getBool("mirrorFront") ?? false
        AVCaptureDevice.requestAccess(for: .video) { granted in
            DispatchQueue.main.async {
                guard granted else { return call.reject("Camera access was not allowed.", "DENIED") }
                guard let webView = self.bridge?.webView, let host = webView.superview else { return call.reject("No web view.") }
                if self.container == nil {
                    let view = UIView(frame: rect)
                    view.backgroundColor = .black
                    view.clipsToBounds = true
                    let preview = AVCaptureVideoPreviewLayer(session: self.session)
                    preview.videoGravity = .resizeAspectFill
                    preview.frame = view.bounds
                    view.layer.addSublayer(preview)
                    host.insertSubview(view, belowSubview: webView)
                    self.container = view
                    self.layer = preview
                    // The page is see-through where it leaves a window for the camera.
                    self.webBackground = webView.backgroundColor
                    webView.isOpaque = false
                    webView.backgroundColor = .clear
                    webView.scrollView.backgroundColor = .clear
                    if #available(iOS 17.2, *) {
                        let capture = AVCaptureEventInteraction { [weak self] event in
                            if event.phase == .ended { self?.notifyListeners("shutter", data: [:]) }
                        }
                        host.addInteraction(capture)
                        self.interaction = capture
                    }
                } else {
                    self.place(rect)
                }
                self.rotation = LpCameraRotation.angle(in: webView)
                self.layer.map { LpCameraRotation.apply(self.rotation, to: $0.connection) }
                self.sessionQueue.async {
                    self.configure(front: front)
                    DispatchQueue.main.async { call.resolve() }
                }
            }
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        sessionQueue.async {
            if self.session.isRunning { self.session.stopRunning() }
            DispatchQueue.main.async {
                if let interaction = self.interaction { self.container?.superview?.removeInteraction(interaction) }
                self.interaction = nil
                self.container?.removeFromSuperview()
                self.container = nil
                self.layer = nil
                if let webView = self.bridge?.webView {
                    webView.isOpaque = true
                    webView.backgroundColor = self.webBackground
                    webView.scrollView.backgroundColor = self.webBackground
                }
                call.resolve()
            }
        }
    }

    @objc func setRect(_ call: CAPPluginCall) {
        let rect = Self.rect(call)
        DispatchQueue.main.async {
            self.place(rect)
            call.resolve()
        }
    }

    @objc func setVisible(_ call: CAPPluginCall) {
        let visible = call.getBool("visible") ?? true
        DispatchQueue.main.async {
            self.container?.isHidden = !visible
            call.resolve()
        }
        sessionQueue.async {
            if visible, !self.session.isRunning { self.session.startRunning() }
            if !visible, self.session.isRunning { self.session.stopRunning() }
        }
    }

    private func place(_ rect: CGRect) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        container?.frame = rect
        layer?.frame = container?.bounds ?? .zero
        CATransaction.commit()
        // LP-209: an iPad turned while the camera shows; never mid-recording, where it would bend the video.
        let angle = LpCameraRotation.angle(in: bridge?.webView)
        guard angle != rotation else { return }
        rotation = angle
        LpCameraRotation.apply(angle, to: layer?.connection)
        sessionQueue.async {
            LpCameraRotation.apply(angle, to: self.photoOutput.connection(with: .video))
            if !self.movieOutput.isRecording { LpCameraRotation.apply(angle, to: self.movieOutput.connection(with: .video)) }
        }
    }

    private static func rect(_ call: CAPPluginCall) -> CGRect {
        CGRect(x: call.getDouble("x") ?? 0, y: call.getDouble("y") ?? 0, width: call.getDouble("width") ?? Double(UIScreen.main.bounds.width), height: call.getDouble("height") ?? Double(UIScreen.main.bounds.height))
    }

    // MARK: Camera

    private func configure(front: Bool) {
        self.front = front
        session.beginConfiguration()
        // Video needs a video format; photos then come at that format's best still size.
        session.sessionPreset = video ? .high : .photo
        if let current = input { session.removeInput(current) }
        let position: AVCaptureDevice.Position = front ? .front : .back
        let closeUp = readBarcodes && !front ? Self.closeUpCamera() : nil
        let device = closeUp ?? AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: position)
        if let device, let added = try? AVCaptureDeviceInput(device: device), session.canAddInput(added) {
            session.addInput(added)
            input = added
            if (try? device.lockForConfiguration()) != nil {
                if device.isFocusModeSupported(.continuousAutoFocus) { device.focusMode = .continuousAutoFocus }
                device.unlockForConfiguration()
            }
        }
        if !session.outputs.contains(photoOutput), session.canAddOutput(photoOutput) {
            session.addOutput(photoOutput)
            photoOutput.maxPhotoQualityPrioritization = .quality
        }
        if video, !session.outputs.contains(movieOutput), session.canAddOutput(movieOutput) {
            session.addOutput(movieOutput)
            movieOutput.maxRecordedDuration = CMTime(seconds: 31, preferredTimescale: 600)
        }
        if #available(iOS 16.0, *), let format = input?.device.activeFormat, let biggest = format.supportedMaxPhotoDimensions.last {
            photoOutput.maxPhotoDimensions = biggest
        }
        if readBarcodes, !session.outputs.contains(frames), session.canAddOutput(frames) {
            frames.alwaysDiscardsLateVideoFrames = true
            frames.setSampleBufferDelegate(self, queue: frameQueue)
            session.addOutput(frames)
        }
        if let connection = photoOutput.connection(with: .video) {
            if connection.isVideoMirroringSupported {
                connection.automaticallyAdjustsVideoMirroring = false
                // The post camera keeps a selfie as it was seen on screen; otherwise as others see it.
                connection.isVideoMirrored = front && mirrorFront
            }
            LpCameraRotation.apply(rotation, to: connection)
        }
        LpCameraRotation.apply(rotation, to: movieOutput.connection(with: .video))
        session.commitConfiguration()
        // After the commit: the format it applies puts the zoom back to 1, the ultra-wide's view.
        if let closeUp, input?.device == closeUp { Self.showAsMainCamera(closeUp) }
        if !session.isRunning { session.startRunning() }
    }

    /// LP-527: the back cameras as one, which iOS moves from the main lens to the ultra-wide when
    /// something is too close for the main one to focus on (a barcode filling the frame). Only where
    /// the ultra-wide can focus: a fixed one is no sharper up close, so those phones keep the main lens.
    private static func closeUpCamera() -> AVCaptureDevice? {
        let types: [AVCaptureDevice.DeviceType] = [.builtInTripleCamera, .builtInDualWideCamera]
        for type in types {
            guard let device = AVCaptureDevice.default(type, for: .video, position: .back),
                  let ultraWide = device.constituentDevices.first(where: { $0.deviceType == .builtInUltraWideCamera }),
                  ultraWide.isFocusModeSupported(.continuousAutoFocus),
                  !device.virtualDeviceSwitchOverVideoZoomFactors.isEmpty
            else { continue }
            return device
        }
        return nil
    }

    /// The joined camera's zoom 1 is the ultra-wide's view; its first switch-over is the main lens's.
    private static func showAsMainCamera(_ device: AVCaptureDevice) {
        guard let main = device.virtualDeviceSwitchOverVideoZoomFactors.first, (try? device.lockForConfiguration()) != nil else { return }
        device.videoZoomFactor = min(max(CGFloat(truncating: main), device.minAvailableVideoZoomFactor), device.maxAvailableVideoZoomFactor)
        if device.primaryConstituentDeviceSwitchingBehavior != .unsupported {
            device.setPrimaryConstituentDeviceSwitchingBehavior(.auto, restrictedSwitchingBehaviorConditions: [])
        }
        if device.isFocusModeSupported(.continuousAutoFocus) { device.focusMode = .continuousAutoFocus }
        device.unlockForConfiguration()
    }

    @objc func flip(_ call: CAPPluginCall) {
        let next = (call.getString("facing") ?? (front ? "back" : "front")) == "front"
        sessionQueue.async {
            self.configure(front: next)
            DispatchQueue.main.async { call.resolve() }
        }
    }

    // MARK: Video (LP-183)

    @objc func startRecording(_ call: CAPPluginCall) {
        AVCaptureDevice.requestAccess(for: .audio) { allowed in
            self.sessionQueue.async {
                guard self.video, !self.movieOutput.isRecording else { return call.reject("Not recording video here.") }
                // The microphone joins only while recording, so the mic indicator is off otherwise.
                if allowed, self.audioInput == nil, let mic = AVCaptureDevice.default(for: .audio), let added = try? AVCaptureDeviceInput(device: mic) {
                    self.session.beginConfiguration()
                    if self.session.canAddInput(added) {
                        self.session.addInput(added)
                        self.audioInput = added
                    }
                    self.session.commitConfiguration()
                }
                // Adding the microphone reconfigures the session for a moment; a recording started
                // before the picture is flowing again ends at once with no file.
                let deadline = Date().addingTimeInterval(1.5)
                while self.movieOutput.connection(with: .video)?.isActive != true, Date() < deadline {
                    Thread.sleep(forTimeInterval: 0.03)
                }
                guard let connection = self.movieOutput.connection(with: .video), connection.isActive else {
                    NSLog("[LpCameraPreview] no active video connection for recording")
                    return call.reject("The camera is not ready to record.")
                }
                self.finished = nil
                let url = FileManager.default.temporaryDirectory.appendingPathComponent("lp-recorded-\(UUID().uuidString).mov")
                self.recordingTo = url
                self.movieOutput.startRecording(to: url, recordingDelegate: self)
                DispatchQueue.main.async { call.resolve() }
            }
        }
    }

    @objc func stopRecording(_ call: CAPPluginCall) {
        sessionQueue.async {
            if let finished = self.finished {
                self.finished = nil
                switch finished {
                case .success(let result): return call.resolve(result)
                case .failure(let error): return call.reject(error.localizedDescription)
                }
            }
            // `isRecording` turns true only once the file has started; a stop before that still
            // ends this recording, and the delegate answers.
            guard self.recordingTo != nil else { return call.reject("Not recording.") }
            self.stopping = call
            self.movieOutput.stopRecording()
        }
    }

    public func fileOutput(_ output: AVCaptureFileOutput, didFinishRecordingTo outputFileURL: URL, from connections: [AVCaptureConnection], error: Error?) {
        let seconds = CMTimeGetSeconds(output.recordedDuration)
        // An error can still mean a whole file (the length limit ends a recording "with an error").
        let usable = error == nil
            || ((error as NSError?)?.userInfo[AVErrorRecordingSuccessfullyFinishedKey] as? Bool ?? false)
        if let error { NSLog("[LpCameraPreview] recording ended: \(error.localizedDescription) usable=\(usable)") }
        let outcome: Result<[String: Any], Error> = usable
            ? .success(["path": outputFileURL.absoluteString, "durationMs": Int((seconds.isFinite ? seconds : 0) * 1000), "type": "video/quicktime"])
            : .failure(error!)
        if !usable { try? FileManager.default.removeItem(at: outputFileURL) }
        sessionQueue.async {
            self.recordingTo = nil
            if let audio = self.audioInput {
                self.session.beginConfiguration()
                self.session.removeInput(audio)
                self.session.commitConfiguration()
                self.audioInput = nil
            }
            if let call = self.stopping {
                self.stopping = nil
                switch outcome {
                case .success(let result): call.resolve(result)
                case .failure(let error): call.reject(error.localizedDescription)
                }
            } else {
                // Ended (by the length limit, or a failure) before the page asked: kept for its stopRecording.
                self.finished = outcome
            }
        }
    }

    @objc func focus(_ call: CAPPluginCall) {
        let point = CGPoint(x: call.getDouble("x") ?? 0, y: call.getDouble("y") ?? 0)
        DispatchQueue.main.async {
            guard let layer = self.layer else { return call.resolve() }
            let devicePoint = layer.captureDevicePointConverted(fromLayerPoint: point)
            self.sessionQueue.async {
                if let device = self.input?.device, (try? device.lockForConfiguration()) != nil {
                    if device.isFocusPointOfInterestSupported {
                        device.focusPointOfInterest = devicePoint
                        // LP-527: keeps focusing on that spot. Focusing once would hold that distance, and
                        // moving closer after a tap stayed blurred.
                        device.focusMode = device.isFocusModeSupported(.continuousAutoFocus) ? .continuousAutoFocus : .autoFocus
                    }
                    if device.isExposurePointOfInterestSupported {
                        device.exposurePointOfInterest = devicePoint
                        device.exposureMode = device.isExposureModeSupported(.continuousAutoExposure) ? .continuousAutoExposure : .autoExpose
                    }
                    device.unlockForConfiguration()
                }
                call.resolve()
            }
        }
    }

    // MARK: Photo

    @objc func takePhoto(_ call: CAPPluginCall) {
        let settings = AVCapturePhotoSettings(format: [AVVideoCodecKey: AVVideoCodecType.jpeg])
        settings.photoQualityPrioritization = .quality
        let delegate = LpPreviewPhotoDelegate { [weak self] dataUrl in
            self?.photoDelegate = nil
            if let dataUrl { call.resolve(["dataUrl": dataUrl]) } else { call.reject("The photo could not be taken.") }
        }
        photoDelegate = delegate
        sessionQueue.async { self.photoOutput.capturePhoto(with: settings, delegate: delegate) }
    }

    // MARK: Barcodes

    public func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        guard readBarcodes, Date().timeIntervalSince(lastRead) > 0.25, let pixels = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        lastRead = Date()
        let request = VNDetectBarcodesRequest()
        request.symbologies = [.ean13, .ean8, .upce]
        try? VNImageRequestHandler(cvPixelBuffer: pixels, orientation: .right, options: [:]).perform([request])
        guard let found = request.results?.first(where: { $0.payloadStringValue != nil }), var text = found.payloadStringValue else { return }
        // UPC-A arrives as EAN-13 with a leading zero; the web reader gives it as 12 digits.
        if found.symbology == .ean13, text.count == 13, text.hasPrefix("0") { text.removeFirst() }
        DispatchQueue.main.async { self.notifyListeners("barcode", data: ["code": text]) }
    }
}

/// One photo: JPEG data URL, upright, at most 2400 px on its long edge.
final class LpPreviewPhotoDelegate: NSObject, AVCapturePhotoCaptureDelegate {
    private let done: (String?) -> Void

    init(done: @escaping (String?) -> Void) {
        self.done = done
    }

    func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto, error: Error?) {
        guard error == nil, let data = photo.fileDataRepresentation(), let image = UIImage(data: data) else { return done(nil) }
        done(LpPhotoPicker.jpeg(image))
    }
}

/// LP-209: the angle a camera's picture is turned so it is upright on the screen. These cameras
/// are held upright on a phone (90, as before); an iPad turns with its screen, so its picture and
/// photos follow the window's orientation. Read on the main thread.
enum LpCameraRotation {
    static func angle(in view: UIView?) -> CGFloat {
        guard UIDevice.current.userInterfaceIdiom == .pad, let orientation = view?.window?.windowScene?.interfaceOrientation else { return 90 }
        switch orientation {
        case .landscapeRight: return 0
        case .landscapeLeft: return 180
        case .portraitUpsideDown: return 270
        default: return 90
        }
    }

    static func apply(_ angle: CGFloat, to connection: AVCaptureConnection?) {
        guard let connection else { return }
        if #available(iOS 17.0, *) {
            if connection.isVideoRotationAngleSupported(angle) { connection.videoRotationAngle = angle }
        } else if connection.isVideoOrientationSupported {
            let orientation: AVCaptureVideoOrientation
            switch angle {
            case 0: orientation = .landscapeRight
            case 180: orientation = .landscapeLeft
            case 270: orientation = .portraitUpsideDown
            default: orientation = .portrait
            }
            connection.videoOrientation = orientation
        }
    }
}
