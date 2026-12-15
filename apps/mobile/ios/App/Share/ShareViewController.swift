import ImageIO
import UIKit
import UniformTypeIdentifiers

/// LP-187: LifePortal in the share sheet (Photos, the camera, other apps). Copies up to 16 shared
/// photos and videos into the App Group (`share-in/<id>/`), writes `share-in/pending.json`, and
/// opens the app (`one.lifeportal.app://share`), whose `LpShare` hands them to the page: the same
/// "Log it as a meal / Post it" choice as on Android. Nothing leaves the phone here.
///
/// Photos are re-saved as JPEG, at most 4096 px on the long side, through ImageIO (a share
/// extension has little memory, and this drops the location and other metadata). Videos are
/// copied as they are; the page applies its own length and size limits.
///
/// LP-457: a web link (Safari, a shop's app) is left as `{at, link, title}` with no files; the
/// page offers to make it a wish.
final class ShareViewController: UIViewController {
    private static let group = "group.one.lifeportal.app"
    private static let limit = 16
    private let label = UILabel()

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .clear
        let card = UIView()
        card.backgroundColor = .secondarySystemBackground
        card.layer.cornerRadius = 18
        card.translatesAutoresizingMaskIntoConstraints = false
        label.text = "Adding to LifePortal…"
        label.font = .preferredFont(forTextStyle: .headline)
        label.textAlignment = .center
        label.numberOfLines = 0
        label.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(label)
        view.addSubview(card)
        NSLayoutConstraint.activate([
            card.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            card.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            card.widthAnchor.constraint(equalToConstant: 260),
            label.topAnchor.constraint(equalTo: card.topAnchor, constant: 24),
            label.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -24),
            label.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 16),
            label.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -16),
        ])
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        Task { await self.collect() }
    }

    private func collect() async {
        guard let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: Self.group) else { return finish(opened: false) }
        let id = UUID().uuidString
        let folder = container.appendingPathComponent("share-in/\(id)", isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let providers = (extensionContext?.inputItems as? [NSExtensionItem] ?? []).flatMap { $0.attachments ?? [] }
        var items: [[String: String]] = []
        for provider in providers.prefix(Self.limit) {
            let index = items.count + 1
            if provider.hasItemConformingToTypeIdentifier(UTType.movie.identifier), let item = await copyVideo(provider, into: folder, index: index) {
                items.append(item)
            } else if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier), let item = await savePhoto(provider, into: folder, index: index) {
                items.append(item)
            }
        }
        if items.isEmpty, let link = await sharedLink(providers) {
            try? FileManager.default.removeItem(at: folder)
            let title = (extensionContext?.inputItems as? [NSExtensionItem])?.first?.attributedContentText?.string ?? ""
            let manifest: [String: Any] = ["at": ISO8601DateFormatter().string(from: Date()), "link": link, "title": String(title.prefix(160))]
            if let data = try? JSONSerialization.data(withJSONObject: manifest) {
                try? data.write(to: container.appendingPathComponent("share-in/pending.json"), options: .atomic)
            }
            return finish(opened: openApp())
        }
        guard !items.isEmpty else { return finish(opened: false, message: "LifePortal can take photos, videos and links.") }
        let manifest: [String: Any] = ["at": ISO8601DateFormatter().string(from: Date()), "folder": id, "items": items]
        if let data = try? JSONSerialization.data(withJSONObject: manifest) {
            try? data.write(to: container.appendingPathComponent("share-in/pending.json"), options: .atomic)
        }
        finish(opened: openApp())
    }

    /// The first http(s) link shared: a URL, or one inside shared text.
    private func sharedLink(_ providers: [NSItemProvider]) async -> String? {
        for provider in providers {
            if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier),
               let url = await load(provider, type: UTType.url.identifier) as? URL,
               url.scheme == "http" || url.scheme == "https" {
                return url.absoluteString
            }
            if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier),
               let text = await load(provider, type: UTType.plainText.identifier) as? String,
               let match = text.range(of: #"https?://[^\s<>"']+"#, options: [.regularExpression, .caseInsensitive]) {
                return String(text[match])
            }
        }
        return nil
    }

    private func load(_ provider: NSItemProvider, type: String) async -> NSSecureCoding? {
        await withCheckedContinuation { done in
            provider.loadItem(forTypeIdentifier: type, options: nil) { item, _ in done.resume(returning: item) }
        }
    }

    /// A photo as JPEG through ImageIO's thumbnail path: rotated upright, at most 4096 px, no metadata.
    private func savePhoto(_ provider: NSItemProvider, into folder: URL, index: Int) async -> [String: String]? {
        guard let source = await fileOrData(provider, type: UTType.image.identifier) else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 4096,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        let name = "\(index).jpg"
        let target = folder.appendingPathComponent(name)
        guard let destination = CGImageDestinationCreateWithURL(target as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: 0.9] as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { return nil }
        return ["path": name, "type": "image/jpeg"]
    }

    private func fileOrData(_ provider: NSItemProvider, type: String) async -> CGImageSource? {
        await withCheckedContinuation { done in
            // The file version keeps memory low; the data version covers apps that only offer bytes.
            provider.loadFileRepresentation(forTypeIdentifier: type) { url, _ in
                if let url, let source = CGImageSourceCreateWithURL(url as CFURL, nil), CGImageSourceGetCount(source) > 0 {
                    // The file is deleted when this returns: read it into a source that keeps its own copy.
                    if let data = try? Data(contentsOf: url) { return done.resume(returning: CGImageSourceCreateWithData(data as CFData, nil)) }
                    return done.resume(returning: source)
                }
                provider.loadDataRepresentation(forTypeIdentifier: type) { data, _ in
                    done.resume(returning: data.flatMap { CGImageSourceCreateWithData($0 as CFData, nil) })
                }
            }
        }
    }

    private func copyVideo(_ provider: NSItemProvider, into folder: URL, index: Int) async -> [String: String]? {
        await withCheckedContinuation { done in
            provider.loadFileRepresentation(forTypeIdentifier: UTType.movie.identifier) { url, _ in
                guard let url else { return done.resume(returning: nil) }
                let ext = url.pathExtension.lowercased() == "mp4" ? "mp4" : "mov"
                let name = "\(index).\(ext)"
                do {
                    try FileManager.default.copyItem(at: url, to: folder.appendingPathComponent(name))
                    done.resume(returning: ["path": name, "type": ext == "mp4" ? "video/mp4" : "video/quicktime"])
                } catch {
                    done.resume(returning: nil)
                }
            }
        }
    }

    /// A share extension has no public way to open its app: this asks the app object found along
    /// the responder chain, as share extensions commonly do. If it does not work, the photos still
    /// wait in the App Group and the app picks them up the next time it opens.
    private func openApp() -> Bool {
        guard let url = URL(string: "one.lifeportal.app://share") else { return false }
        let selector = NSSelectorFromString("openURL:options:completionHandler:")
        var responder: UIResponder? = self
        while let current = responder {
            if current.responds(to: selector), current.isKind(of: NSClassFromString("UIApplication") ?? NSObject.self) {
                typealias Open = @convention(c) (AnyObject, Selector, URL, NSDictionary, Any?) -> Void
                let open = unsafeBitCast(current.method(for: selector), to: Open.self)
                open(current, selector, url, NSDictionary(), nil)
                return true
            }
            responder = current.next
        }
        return false
    }

    private func finish(opened: Bool, message: String? = nil) {
        DispatchQueue.main.async {
            self.label.text = message ?? (opened ? "Opening LifePortal…" : "Added. Open LifePortal to log or post it.")
            DispatchQueue.main.asyncAfter(deadline: .now() + (opened ? 0.4 : 1.6)) {
                self.extensionContext?.completeRequest(returningItems: nil)
            }
        }
    }
}
