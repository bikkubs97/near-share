import Foundation
import Testing
@testable import NearbyShare

@Test func plainTextPreservesClipboard() throws {
    let input = "Hello 🌐\nhttps://example.org/a b  "
    let item = SharedText(input)
    let meta = try Sharing_Nearby_TextMetadata(serializedData: item.metadata.serializedData())
    #expect(meta.type == .text)
    #expect(meta.size == Int64(input.utf8.count))
    #expect(item.data == Data(input.utf8))
    #expect(meta.payloadID == item.metadata.payloadID)
    #expect(SharedText("file:///example").metadata.type == .text)
}
@Test func webLinkPreservesQuery() throws {
    let url = "https://example.org/a%20b?q=hello&lang=en#demo"
    let item = SharedText(url)
    #expect(item.metadata.type == .url)
    #expect(item.metadata.textTitle == "example.org")
    #expect(item.data == Data(url.utf8))
}
@Test func quickShareQRKey() {
    let manager = NearbyConnectionManager.shared
    let first = manager.generateQrCodeKey()
    manager.clearQrCodeKey()
    let second = manager.generateQrCodeKey()
    #expect(!first.isEmpty && first != second)
    manager.clearQrCodeKey()
}

import CryptoKit
@Test func keyCoordinatesRoundTrip() throws {
    for _ in 0..<64 {
        let key = P256.KeyAgreement.PrivateKey().publicKey
        let encoded = KeyExchange.encode(key)
        let restored = try KeyExchange.decode(encoded.ecP256PublicKey)
        #expect(restored.x963Representation == key.x963Representation)
    }
}

@Test func progressThrottlesButAlwaysReportsCompletion() {
    var reports = [Int64]()
    var meter = TransferMeter()
    meter.report = { bytes, _, _ in reports.append(bytes) }
    meter.begin(100, now: 0)
    for i in 1...100 { meter.advance(1, now: Double(i)/100) }
    #expect(reports.first == 0)
    #expect(reports.last == 100)
    #expect(reports.count <= 6)
    #expect(reports == reports.sorted())
}
