// swift-tools-version: 5.9
import PackageDescription
let package = Package(
    name: "NearShare", platforms: [.macOS(.v13)],
    dependencies: [
        .package(url: "https://github.com/apple/swift-protobuf.git", exact: "1.21.0"),
    ],
    targets: [
        .target(name: "NearbyShare", dependencies: [.product(name:"SwiftProtobuf",package:"swift-protobuf")], path:"NearbyShare", exclude:["GenerateProtobuf.sh","ProtobufSource"]),
        .executableTarget(name:"NearShare",dependencies:["NearbyShare"],path:"Bridge"),
        .testTarget(name:"QuickShareTests",dependencies:["NearbyShare"],path:"Tests")
    ])
