import Foundation

// Read the shared preference once for each new incoming request.
func receiveFolder() throws -> URL {
    let fm = FileManager.default
    if let settings = ProcessInfo.processInfo.environment["NEAR_SHARE_FOLDER_FILE"],
       fm.fileExists(atPath: settings) {
        let data = try Data(contentsOf: URL(fileURLWithPath: settings))
        let path = try JSONDecoder().decode(String.self, from: data)
        guard path.hasPrefix("/"), fm.isWritableFile(atPath: path) else {
            throw NearbyError.inputOutput
        }
        return URL(fileURLWithPath: path, isDirectory: true).resolvingSymlinksInPath()
    }
    let base = try fm.url(for: .downloadsDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
    let folder = base.appendingPathComponent("Near Share", isDirectory: true)
    try fm.createDirectory(at: folder, withIntermediateDirectories: true)
    return folder.resolvingSymlinksInPath()
}
