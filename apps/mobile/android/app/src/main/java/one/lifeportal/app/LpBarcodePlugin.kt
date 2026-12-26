package one.lifeportal.app

import android.graphics.BitmapFactory
import android.util.Base64
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage

/**
 * The product numbers among the barcodes found, shop codes (EAN, UPC) first.
 *
 * LP-554: some makers print their product number as Code 128. That kind of barcode also carries
 * parcel, batch and shelf numbers, so it counts only as 12 or 13 digits whose check digit holds.
 */
internal fun retailCodes(found: List<Barcode>): List<String> {
    val (other, shop) = found.partition { it.format == Barcode.FORMAT_CODE_128 }
    return shop.mapNotNull { it.rawValue } + other.mapNotNull { it.rawValue }.filter(::isProductNumber)
}

private fun isProductNumber(text: String): Boolean {
    if (text.length !in 12..13 || text.any { it !in '0'..'9' }) return false
    // Weights 1, 3, 1, 3… from the right, the check digit included: the sum ends in 0.
    return text.reversed().withIndex().sumOf { (index, digit) -> (digit - '0') * (if (index % 2 == 0) 1 else 3) } % 10 == 0
}

/**
 * LP-150: retail barcodes read by Google's ML Kit (the model ships inside the app, so it works
 * without Play services and offline) instead of the web's zxing reader. The food camera keeps its
 * own camera on screen and hands over the middle band of a frame as a JPEG; nothing leaves the
 * phone.
 */
@CapacitorPlugin(name = "LpBarcode")
class LpBarcodePlugin : Plugin() {
    private val scanner by lazy {
        BarcodeScanning.getClient(
            BarcodeScannerOptions.Builder()
                .setBarcodeFormats(Barcode.FORMAT_EAN_13, Barcode.FORMAT_EAN_8, Barcode.FORMAT_UPC_A, Barcode.FORMAT_UPC_E, Barcode.FORMAT_CODE_128)
                .build(),
        )
    }

    @PluginMethod
    fun read(call: PluginCall) {
        val encoded = call.getString("image") ?: return call.reject("`image` is required.")
        val bytes = try {
            Base64.decode(encoded.substringAfter(","), Base64.DEFAULT)
        } catch (_: IllegalArgumentException) {
            return call.resolve(JSObject().put("codes", JSArray()))
        }
        val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
            ?: return call.resolve(JSObject().put("codes", JSArray()))
        scanner.process(InputImage.fromBitmap(bitmap, 0))
            .addOnSuccessListener { found ->
                val codes = JSArray()
                retailCodes(found).forEach { codes.put(it) }
                call.resolve(JSObject().put("codes", codes))
            }
            .addOnFailureListener { call.resolve(JSObject().put("codes", JSArray())) }
    }
}
