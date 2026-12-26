import Capacitor
import UIKit
import Vision

/// LP-150: retail barcodes read by Apple's Vision instead of the web's zxing reader: faster, and it
/// copes with low light and a moving hand. The food camera keeps its own camera on screen and hands
/// over the middle band of a frame (a JPEG, a few times a second); nothing leaves the phone.
///
/// UPC-A codes come from Vision as 13-digit EAN-13 with a leading zero; they are returned as the
/// 12 digits the web reader gives, so a food saved from one reader is found by the other.
///
/// Registered by `MainViewController.capacitorDidLoad()`.
@objc(LpBarcodePlugin)
public class LpBarcodePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "LpBarcodePlugin"
    public let jsName = "LpBarcode"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
    ]

    private let queue = DispatchQueue(label: "one.lifeportal.barcode", qos: .userInitiated)

    @objc func read(_ call: CAPPluginCall) {
        guard let encoded = call.getString("image") else {
            call.reject("`image` is required.")
            return
        }
        queue.async {
            let base64 = encoded.components(separatedBy: ",").last ?? encoded
            guard let data = Data(base64Encoded: base64), let image = UIImage(data: data)?.cgImage else {
                call.resolve(["codes": []])
                return
            }
            let request = VNDetectBarcodesRequest()
            request.symbologies = LpRetailCode.symbologies
            let handler = VNImageRequestHandler(cgImage: image, options: [:])
            do {
                try handler.perform([request])
            } catch {
                call.resolve(["codes": []])
                return
            }
            call.resolve(["codes": LpRetailCode.codes(in: request.results ?? [])])
        }
    }
}

/// The product numbers among the barcodes Vision found, shop codes (EAN, UPC) first.
///
/// LP-554: some makers print their product number as Code 128. That kind of barcode also carries
/// parcel, batch and shelf numbers, so it counts only as 12 or 13 digits whose check digit holds.
enum LpRetailCode {
    static let symbologies: [VNBarcodeSymbology] = [.ean13, .ean8, .upce, .code128]

    static func codes(in found: [VNBarcodeObservation]) -> [String] {
        let shop = found.filter { $0.symbology != .code128 }.compactMap { observation -> String? in
            guard var text = observation.payloadStringValue else { return nil }
            // UPC-A arrives as EAN-13 with a leading zero; the web reader gives it as 12 digits.
            if observation.symbology == .ean13, text.count == 13, text.hasPrefix("0") { text.removeFirst() }
            return text
        }
        let other = found.filter { $0.symbology == .code128 }.compactMap { $0.payloadStringValue }.filter(isProductNumber)
        return shop + other
    }

    static func isProductNumber(_ text: String) -> Bool {
        let digits = text.compactMap { $0.isASCII ? $0.wholeNumberValue : nil }
        guard digits.count == text.count, digits.count == 12 || digits.count == 13 else { return false }
        // Weights 1, 3, 1, 3… from the right, the check digit included: the sum ends in 0.
        let sum = digits.reversed().enumerated().reduce(0) { $0 + $1.element * ($1.offset % 2 == 0 ? 1 : 3) }
        return sum % 10 == 0
    }
}
