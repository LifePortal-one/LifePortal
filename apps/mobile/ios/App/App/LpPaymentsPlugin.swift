import AppIntents
import Capacitor
import Foundation
import Security
import UIKit

/// LP-570: payments logged from notifications. iOS lets no app read another app's notifications,
/// but the person's own shortcut can (iOS 27: "When I receive a notification from Wallet") and hand
/// the text to `LogPaymentIntent`, which sends it to our server. All the reading happens there.
///
/// The page (`lib/native-payments.ts`) gives this phone a capture token, kept in the Keychain: it
/// can only submit payments, and is refused once revoked or once the account loses Money. Nothing
/// about a payment is ever written to the phone.
///
/// Registered by `MainViewController.capacitorDidLoad()`.
@objc(LpPaymentsPlugin)
public class LpPaymentsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "LpPaymentsPlugin"
    public let jsName = "LpPayments"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setToken", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openShortcuts", returnType: CAPPluginReturnPromise),
    ]

    @objc func status(_ call: CAPPluginCall) {
        guard #available(iOS 16.0, *) else {
            call.resolve(["supported": false])
            return
        }
        var answer: [String: Any] = ["supported": true]
        if let held = LpPaymentKey.read() { answer["tokenId"] = held.tokenId }
        call.resolve(answer)
    }

    @objc func setToken(_ call: CAPPluginCall) {
        guard let url = call.getString("url"), URL(string: url)?.scheme == "https" || url.hasPrefix("http://localhost"),
              let token = call.getString("token"), let tokenId = call.getString("tokenId") else {
            call.reject("url, token and tokenId are required")
            return
        }
        guard LpPaymentKey.write(LpPaymentKey(url: url, token: token, tokenId: tokenId)) else {
            call.reject("The phone could not keep the key.")
            return
        }
        call.resolve()
    }

    @objc func clear(_ call: CAPPluginCall) {
        LpPaymentKey.remove()
        call.resolve()
    }

    @objc func openShortcuts(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let url = URL(string: "shortcuts://") else { return call.resolve() }
            UIApplication.shared.open(url) { _ in call.resolve() }
        }
    }
}

/// Where to send a payment and with which token: one Keychain item, readable after the first unlock
/// (a payment is often made with the phone locked), never synced to other devices.
struct LpPaymentKey: Codable {
    let url: String
    let token: String
    let tokenId: String

    private static let base: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrAccount as String: "lp.payments.key",
    ]

    static func write(_ key: LpPaymentKey) -> Bool {
        remove()
        guard let data = try? JSONEncoder().encode(key) else { return false }
        var item = base
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(item as CFDictionary, nil) == errSecSuccess
    }

    static func read() -> LpPaymentKey? {
        var query = base
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        return try? JSONDecoder().decode(LpPaymentKey.self, from: data)
    }

    static func remove() {
        SecItemDelete(base as CFDictionary)
    }
}

/// The one action a shortcut needs. Every app build shows it in Shortcuts (iOS reads actions from
/// the app itself, so no account setting can hide it); without a token it only says it is off.
@available(iOS 16.0, *)
struct LogPaymentIntent: AppIntent {
    static var title: LocalizedStringResource = "Log payment"
    static var description = IntentDescription("Logs a payment in LifePortal from the text of a Wallet notification or a bank message. Turn on payment capture in LifePortal first.")
    static var openAppWhenRun = false
    static var authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

    @Parameter(title: "Notification", description: "The text of the notification or bank message")
    var message: String

    @Parameter(title: "Title", description: "The notification's title: the card's bank, in Wallet")
    var heading: String?

    @Parameter(title: "Subtitle", description: "The notification's subtitle: the shop, in Wallet")
    var subheading: String?

    static var parameterSummary: some ParameterSummary {
        Summary("Log payment from \(\.$message)") {
            \.$heading
            \.$subheading
        }
    }

    func perform() async throws -> some IntentResult {
        guard let key = LpPaymentKey.read(), let url = URL(string: key.url) else { throw LogPaymentError.off }
        // As the notification reads: title, subtitle, text. One already inside the text is not repeated.
        let above = [heading, subheading].compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty && !message.contains($0) }
        let text = (above + [message]).joined(separator: "\n")

        // The phone's own wall clock with its offset: the server takes the payment's day from it.
        let clock = ISO8601DateFormatter()
        clock.timeZone = .current
        var request = URLRequest(url: url, timeoutInterval: 8)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(key.token, forHTTPHeaderField: "X-Ingest-Token")
        request.httpBody = try JSONSerialization.data(withJSONObject: [
            "source": "notification",
            "raw": String(text.prefix(1000)),
            "at": clock.string(from: Date()),
        ])

        // iOS gives a background action about half a minute. The same text again within two minutes
        // is one payment to the server, so a lost answer is safe to repeat.
        for attempt in 0..<3 {
            if attempt > 0 { try await Task.sleep(nanoseconds: 1_500_000_000) }
            guard let (_, response) = try? await URLSession.shared.data(for: request),
                  let status = (response as? HTTPURLResponse)?.statusCode else { continue }
            if (200..<300).contains(status) { return .result() }
            if status == 401 || status == 403 { throw LogPaymentError.off }
            if status < 500 { break }
        }
        throw LogPaymentError.notSent
    }
}

@available(iOS 16.0, *)
enum LogPaymentError: Error, CustomLocalizedStringResourceConvertible {
    case off
    case notSent

    var localizedStringResource: LocalizedStringResource {
        switch self {
        case .off: return "Payment capture is off. Turn it on in LifePortal, under Money."
        case .notSent: return "A payment could not be logged. Add it by hand in LifePortal."
        }
    }
}
