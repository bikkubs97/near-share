import Foundation
import NearbyShare

// Reserve stdout for newline-delimited events, including in debug builds.
let output = FileHandle(fileDescriptor: dup(STDOUT_FILENO))
dup2(STDERR_FILENO, STDOUT_FILENO)
func emit(_ event: [String:Any]) {
    guard var data = try? JSONSerialization.data(withJSONObject:event) else { return }
    data.append(10)
    output.write(data)
}
let manager = NearbyConnectionManager.shared
final class Bridge: MainAppDelegate, ShareExtensionDelegate {
    var devices = Set<String>()
    var browsing = false
    var target: String?
    func command(_ message: [String:Any]) {
        let id = message["id"] as? String ?? ""
        switch message["cmd"] as? String {
        case "discover" where !browsing:
            browsing = true
            manager.addShareExtensionDelegate(self)
            manager.startDeviceDiscovery()
        case "qr" where browsing:
            emit(["kind":"qr","url":"https://quickshare.google/qrcode#key="+manager.generateQrCodeKey()])
        case "hideQR": manager.clearQrCodeKey()
        case "stop" where browsing:
            manager.clearQrCodeKey()
            manager.removeShareExtensionDelegate(self)
            manager.stopDeviceDiscovery()
            devices.removeAll()
            browsing = false
        case "consent":
            manager.submitUserConsent(transferID:id, accept:message["accept"] as? Bool == true)
        case "send":
            guard target == nil, devices.contains(id) else {
                emit(["kind":"error","text":"Device unavailable"])
                return
            }
            if let text = message["text"] as? String, !text.isEmpty {
                target = id
                manager.startOutgoingTransfer(deviceID:id,delegate:self,urls:[],text:text)
            } else if let paths = message["paths"] as? [String], !paths.isEmpty {
                target = id
                manager.startOutgoingTransfer(deviceID:id,delegate:self,urls:paths.map { URL(fileURLWithPath: $0) })
            } else {
                emit(["kind":"error","text":"Choose a file or text first"])
            }
        case "cancel":
            if let id = target { manager.cancelOutgoingTransfer(id:id) }
            target = nil
        default: break
        }
    }
    func obtainUserConsent(for transfer: TransferMetadata, from device: RemoteDeviceInfo) {
        emit(["kind":"request","id":transfer.id,"name":device.name,"pin":transfer.pinCode ?? "",
              "files":transfer.files.map { $0.name },
              "paths":transfer.paths,
              "label":transfer.textDescription ?? transfer.files.map{$0.name}.joined(separator:", "),
              "size":transfer.files.reduce(0.0){$0+Double($1.size)}])
    }
    func incomingTransfer(id: String, didFinishWith error: Error?) {
        emit(["kind":"received","id":id,"ok":error == nil])
    }
    func addDevice(device: RemoteDeviceInfo) {
        guard let id = device.id else { return }
        devices.insert(id)
        emit(["kind":"device","id":id,"name":device.name])
    }
    func removeDevice(id: String) {
        devices.remove(id)
        emit(["kind":"remove","id":id])
    }
    func startTransferWithQrCode(device: RemoteDeviceInfo) {
        guard let id = device.id else { return }
        devices.insert(id)
        emit(["kind":"qrdevice","id":id,"name":device.name])
    }
    func connectionWasEstablished(pinCode: String) { emit(["kind":"pin","pin":pinCode]) }
    func connectionFailed(with error: Error) {
        target = nil
        emit(["kind":"error","text":"Transfer failed or declined"])
    }
    func transferFinished() { target = nil; emit(["kind":"sent"]) }
}
let bridge = Bridge()
manager.mainAppDelegate = bridge
manager.progress = { id, incoming, bytes, total, elapsed in
    emit(["kind":"progress", "id":id, "incoming":incoming, "bytes":bytes, "total":total, "elapsed":elapsed])
}
manager.visibility = { emit(["kind":"visible","ok":$0,"name":Host.current().localizedName ?? "Mac"]) }
let observer = NotificationCenter.default.addObserver(forName:.init("ReceivedText"),object:nil,queue:.main) {
    if let text = $0.object as? String { emit(["kind":"text","text":text]) }
}
manager.becomeVisible()
DispatchQueue.global().async {
    while let line = readLine() {
        if let message = try? JSONSerialization.jsonObject(with:Data(line.utf8)) as? [String:Any] {
            DispatchQueue.main.async { bridge.command(message) }
        }
    }
    exit(0)
}
RunLoop.main.run()
