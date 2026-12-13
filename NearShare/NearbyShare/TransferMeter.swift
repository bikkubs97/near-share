import Foundation

/// Count bytes on the connection queue and limit UI updates to five per second.
struct TransferMeter {
    var report: ((Int64, Int64, TimeInterval) -> Void)?
    private var total: Int64 = 0
    private var completed: Int64 = 0
    private var started: TimeInterval = 0
    private var last: TimeInterval = 0

    mutating func begin(_ size: Int64, now: TimeInterval = ProcessInfo.processInfo.systemUptime) {
        total = size
        completed = 0
        started = now
        last = now
        report?(0, total, 0)
    }

    @discardableResult
    mutating func advance(_ bytes: Int, now: TimeInterval = ProcessInfo.processInfo.systemUptime) -> Bool {
        completed += Int64(bytes)
        guard completed == total || now - last >= 0.2 else { return false }
        last = now
        report?(completed, total, now - started)
        return true
    }
}
