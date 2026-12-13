import CryptoKit
import Foundation

// Quick Share encodes UKEY2 coordinates as signed, big-endian integers.
// CryptoKit expects two unsigned, fixed-width coordinates.
enum KeyExchange {
    static func encode(_ key: P256.KeyAgreement.PublicKey) -> Securemessage_GenericPublicKey {
        func signed(_ bytes: Data) -> Data {
            let magnitude = bytes.drop(while: { $0 == 0 })
            guard let first = magnitude.first else { return Data([0]) }
            return first >= 128 ? Data([0]) + magnitude : Data(magnitude)
        }
        let point = key.x963Representation
        var result = Securemessage_GenericPublicKey()
        result.type = .ecP256
        result.ecP256PublicKey.x = signed(point.dropFirst().prefix(32))
        result.ecP256PublicKey.y = signed(point.suffix(32))
        return result
    }

    static func decode(_ key: Securemessage_EcP256PublicKey) throws -> P256.KeyAgreement.PublicKey {
        func coordinate(_ value: Data) throws -> Data {
            guard !value.isEmpty, value.count <= 32 || (value.count == 33 && value.first == 0) else {
                throw NearbyError.ukey2
            }
            let bytes = value.suffix(32)
            return Data(repeating: 0, count: 32 - bytes.count) + bytes
        }
        let point = try Data([4]) + coordinate(key.x) + coordinate(key.y)
        return try P256.KeyAgreement.PublicKey(x963Representation: point)
    }
}
