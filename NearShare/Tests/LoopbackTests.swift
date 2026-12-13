import Foundation
import Network
import Testing
@testable import NearbyShare

private final class Receiver: InboundNearbyConnectionDelegate {
    var connection: InboundNearbyConnection?
    var sender: OutboundNearbyConnection?
    var result: String?
    var expectedFiles: Set<String> = []
    var finished = false
    var acceptedAt = 0.0
    func obtainUserConsent(for transfer: TransferMetadata, from device: RemoteDeviceInfo, connection: InboundNearbyConnection) {
        let matches = sender?.pinCode != nil && transfer.pinCode == sender?.pinCode && Set(transfer.files.map { $0.name }) == expectedFiles
        acceptedAt = ProcessInfo.processInfo.systemUptime
        #expect(matches)
        connection.submitUserConsent(accepted: matches)
    }
    func connectionWasTerminated(connection: InboundNearbyConnection, error: Error?) {
        if self.connection === connection { finished = true; self.connection = nil }
    }
}

@Test @MainActor func textOverLocalQuickShare() async throws {
    let receiver = Receiver()
    let params = NWParameters.tcp
    params.requiredInterfaceType = .loopback
    let listener = try NWListener(using: params)
    listener.newConnectionHandler = { socket in
        let connection = InboundNearbyConnection(connection: socket, id: "test")
        receiver.connection = connection
        connection.delegate = receiver
        connection.start()
    }
    listener.start(queue: .main)
    defer { listener.cancel() }
    for _ in 0..<100 where (listener.port?.rawValue ?? 0) == 0 { try await Task.sleep(nanoseconds: 20_000_000) }
    let port = try #require(listener.port)
    try #require(port.rawValue != 0)
    let observer = NotificationCenter.default.addObserver(forName: .init("ReceivedText"), object: nil, queue: .main) {
        receiver.result = $0.object as? String
    }
    defer { NotificationCenter.default.removeObserver(observer) }
    for text in ["Hello 🌐\nQuick Share", "https://example.org/a?b=c#demo"] {
        receiver.result = nil
        let socket = NWConnection(host:.ipv4(.loopback),port:port,using:.tcp)
        let sender = OutboundNearbyConnection(connection: socket, id: "local", urlsToSend: [], text: text)
        receiver.sender = sender
        sender.start()
        for _ in 0..<320 where receiver.result == nil {
            try await Task.sleep(nanoseconds: 20_000_000)
        }
        #expect(receiver.result == text, "socket \(socket.state), listener \(listener.state) port \(port), incoming \(receiver.connection != nil), PIN created \(sender.pinCode != nil), error \(String(describing: sender.lastError))")
        if receiver.result == nil { break }
        socket.cancel()
    }
}

@Test @MainActor func fileOverLocalQuickShare() async throws {
    let fm = FileManager.default
    let root = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    let folder = root.appendingPathComponent("received")
    try fm.createDirectory(at: folder, withIntermediateDirectories: true)
    defer { try? fm.removeItem(at: root) }
    let settings = root.appendingPathComponent("folder.json")
    try JSONEncoder().encode(folder.path).write(to: settings)
    let previous = ProcessInfo.processInfo.environment["NEAR_SHARE_FOLDER_FILE"]
    setenv("NEAR_SHARE_FOLDER_FILE", settings.path, 1)
    defer {
        if let previous { setenv("NEAR_SHARE_FOLDER_FILE", previous, 1) }
        else { unsetenv("NEAR_SHARE_FOLDER_FILE") }
    }
    let receiver = Receiver()
    let params = NWParameters.tcp
    params.requiredInterfaceType = .loopback
    let listener = try NWListener(using: params)
    listener.newConnectionHandler = { socket in
        let incoming = InboundNearbyConnection(connection: socket, id: "test-file")
        receiver.connection = incoming
        incoming.delegate = receiver
        incoming.start()
    }
    listener.start(queue: .main)
    defer { listener.cancel() }
    for _ in 0..<100 where (listener.port?.rawValue ?? 0) == 0 { try await Task.sleep(nanoseconds: 20_000_000) }
    let port = try #require(listener.port)
    try #require(port.rawValue != 0)
    let name = "sample.bin"
    let input = root.appendingPathComponent(name)
    let data = Data.randomData(length: 32 * 1024 * 1024 + 123)
    try data.write(to: input)
    let other = root.appendingPathComponent("other")
    try fm.createDirectory(at: other, withIntermediateDirectories: true)
    let duplicate = other.appendingPathComponent(name)
    let extra = Data("Another file 🌐".utf8)
    try extra.write(to: duplicate)
    let empty = root.appendingPathComponent("empty.txt")
    try Data().write(to: empty)
    receiver.expectedFiles = [name, "sample (2).bin", "empty.txt"]
    let socket = NWConnection(host:.ipv4(.loopback), port:port, using:.tcp)
    defer { socket.cancel() }
    let sender = OutboundNearbyConnection(connection:socket, id:"local", urlsToSend:[input,empty,duplicate], text:nil)
    receiver.sender = sender
    let start = ProcessInfo.processInfo.systemUptime
    sender.start()
    for _ in 0..<3000 where !receiver.finished { try await Task.sleep(nanoseconds: 5_000_000) }
    let end = ProcessInfo.processInfo.systemUptime
    try #require(receiver.finished)
    let actual = try Data(contentsOf: folder.appendingPathComponent(name))
    #expect(actual == data)
    let second = try Data(contentsOf: folder.appendingPathComponent("sample (2).bin"))
    let zero = try Data(contentsOf: folder.appendingPathComponent("empty.txt"))
    #expect(second == extra)
    #expect(zero.isEmpty)
    print("Benchmark: setup=\(receiver.acceptedAt-start)s total=\(end-start)s throughput=\(Double(data.count)/1e6/(end-receiver.acceptedAt)) MB/s")
}
