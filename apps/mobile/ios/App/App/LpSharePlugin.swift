import Capacitor
import UIKit

/// LP-187: what the share extension (`Share/ShareViewController.swift`) left in the App Group,
/// handed to the page as Android's `LpShare` does (`lib/share-in.ts`): `shared` with
/// `{items: [{path, type}]}`, kept until the page listens. Checked when the plugin loads and
/// whenever the app comes to the front (the extension opens it, or the person does). A shared web
/// link (LP-457) comes as `{items: [], link, title}`. A share is
/// taken once and only within an hour; older folders are removed.
///
/// Registered by `MainViewController.capacitorDidLoad()`.
@objc(LpSharePlugin)
public class LpSharePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "LpSharePlugin"
    public let jsName = "LpShare"
    public let pluginMethods: [CAPPluginMethod] = []

    private static let group = "group.one.lifeportal.app"
    private static let maxAge: TimeInterval = 60 * 60
    private var observer: NSObjectProtocol?

    override public func load() {
        observer = NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            self?.check()
        }
        check()
    }

    deinit {
        if let observer { NotificationCenter.default.removeObserver(observer) }
    }

    private func check() {
        guard let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: Self.group) else { return }
        let root = container.appendingPathComponent("share-in", isDirectory: true)
        let manifest = root.appendingPathComponent("pending.json")
        defer { tidy(root) }
        guard let data = try? Data(contentsOf: manifest) else { return }
        // Taken once, even if it cannot be read.
        try? FileManager.default.removeItem(at: manifest)
        guard let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let at = (body["at"] as? String).flatMap({ ISO8601DateFormatter().date(from: $0) }),
              Date().timeIntervalSince(at) < Self.maxAge else { return }
        // LP-457: a shared web link, with no files.
        if let link = body["link"] as? String, link.hasPrefix("http") {
            notifyListeners("shared", data: ["items": [], "link": String(link.prefix(2000)), "title": (body["title"] as? String) ?? ""], retainUntilConsumed: true)
            return
        }
        guard let id = body["folder"] as? String, UUID(uuidString: id) != nil,
              let items = body["items"] as? [[String: String]] else { return }
        let folder = root.appendingPathComponent(id, isDirectory: true)
        let shared: [[String: String]] = items.compactMap { item in
            guard let name = item["path"], let type = item["type"], !name.contains("/") else { return nil }
            let file = folder.appendingPathComponent(name)
            return FileManager.default.fileExists(atPath: file.path) ? ["path": file.path, "type": type] : nil
        }
        if !shared.isEmpty { notifyListeners("shared", data: ["items": shared], retainUntilConsumed: true) }
    }

    /// Folders older than an hour go: the page has read what it was given by then.
    private func tidy(_ root: URL) {
        let folders = (try? FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
        for folder in folders where folder.hasDirectoryPath && Date().timeIntervalSince(modified(folder)) > Self.maxAge {
            try? FileManager.default.removeItem(at: folder)
        }
    }

    private func modified(_ url: URL) -> Date {
        (try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
    }
}
