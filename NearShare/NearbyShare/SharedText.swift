import Foundation

struct SharedText {
    let data: Data
    let metadata: Sharing_Nearby_TextMetadata

    init(_ text: String) {
        data = Data(text.utf8)
        var info = Sharing_Nearby_TextMetadata()
        info.type = .text
        info.textTitle = "Text"
        if text.rangeOfCharacter(from: .whitespacesAndNewlines) == nil,
           let url = URL(string: text), let scheme = url.scheme?.lowercased(),
           ["https", "http"].contains(scheme), let host = url.host, !host.isEmpty {
            info.type = .url
            info.textTitle = host
        }
        info.payloadID = Int64.random(in: 1...Int64.max)
        info.size = Int64(data.count)
        metadata = info
    }
}
