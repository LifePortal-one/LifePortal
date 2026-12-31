import Capacitor
import Foundation
import UIKit

/// LP-130: which file of the bundled web app answers an address. A copy of
/// `apps/web/src/lib/native-routes.ts` (the reference, with its test): change both together.
/// `basePath` is set by Capacitor, and by the live updater when it switches bundles.
struct BundleRouter: Router {
    var basePath: String = ""

    func route(for path: String) -> String {
        let base = basePath
        return base + BundleRouter.resolve(path) { file in
            var isDirectory: ObjCBool = false
            return FileManager.default.fileExists(atPath: base + file, isDirectory: &isDirectory) && !isDirectory.boolValue
        }
    }

    static func resolve(_ path: String, exists: (String) -> Bool) -> String {
        var clean = path
        if let cut = clean.firstIndex(where: { $0 == "?" || $0 == "#" }) { clean = String(clean[..<cut]) }
        if clean.count > 1 && clean.hasSuffix("/") { clean.removeLast() }
        if clean.isEmpty || clean == "/" { return "/index.html" }
        if let direct = firstExisting(clean, exists) { return direct }

        var segments = clean.components(separatedBy: "/")
        if segments.count > 1 && segments[1].hasPrefix("@") && segments[1].count > 1 {
            segments = ["", "u", String(segments[1].dropFirst())] + segments.dropFirst(2)
        }
        let aliased = segments.joined(separator: "/")
        if aliased != clean, let found = firstExisting(aliased, exists) { return found }
        for index in 1..<segments.count {
            let segment = segments[index]
            var kept = ""
            if index == segments.count - 1 {
                if segment.hasSuffix(".txt") { kept = ".txt" } else if segment.hasSuffix(".html") { kept = ".html" }
            }
            var candidate = segments
            candidate[index] = "_" + kept
            if let found = firstExisting(candidate.joined(separator: "/"), exists) { return found }
        }
        return "/index.html"
    }

    private static func firstExisting(_ path: String, _ exists: (String) -> Bool) -> String? {
        let name = path.components(separatedBy: "/").last ?? ""
        let candidates = name.contains(".") ? [path] : [path + ".html", path + "/index.html"]
        return candidates.first(where: exists)
    }
}

/// The app's web view controller (Main.storyboard): Capacitor's, with the bundle's routing.
/// LP-140: the edge swipe goes back, as in every iPhone app (and as in Safari, which the web app
/// already follows: a back swipe is a `popstate`, the same as the shell's back arrow).
class MainViewController: CAPBridgeViewController {
    override open func router() -> Router {
        return BundleRouter()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        webView?.allowsBackForwardNavigationGestures = true
    }

    /// LP-139: the app's own plugins (sign-in sheets), beside the ones `cap sync` lists.
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(LpAuthPlugin())
        bridge?.registerPluginInstance(NativeChromePlugin())
        bridge?.registerPluginInstance(LpHealthPlugin())
        bridge?.registerPluginInstance(LpLiveWorkoutPlugin())
        bridge?.registerPluginInstance(LpWidgetsPlugin())
        bridge?.registerPluginInstance(LpOutboxPlugin())
        bridge?.registerPluginInstance(LpPaymentsPlugin())
        bridge?.registerPluginInstance(LpShutterPlugin())
        bridge?.registerPluginInstance(LpBarcodePlugin())
        bridge?.registerPluginInstance(LpCameraPlugin())
        bridge?.registerPluginInstance(LpCameraPreviewPlugin())
        bridge?.registerPluginInstance(LpPushPlugin())
        bridge?.registerPluginInstance(LpSharePlugin())
    }
}

/// LP-256: shaking the phone opens "Report a problem". UIKit's own shake gesture needs no motion
/// permission (the web's devicemotion does on iOS); NativeChromePlugin passes it on. Heard on the
/// window, the end of every responder chain: the view controller missed it whenever the web
/// view's content held first responder and nothing passed the event up, or nothing held it.
extension UIWindow {
    override open func motionEnded(_ motion: UIEvent.EventSubtype, with event: UIEvent?) {
        if motion == .motionShake { NotificationCenter.default.post(name: .lpShake, object: nil) }
        super.motionEnded(motion, with: event)
    }
}
