//
//  OutboundNearbyConnection.swift
//  NearbyShare
//
//  Created by Grishka on 23.09.2023.
//

import Foundation
import Network
import CryptoKit
import CommonCrypto
import System
import UniformTypeIdentifiers


class OutboundNearbyConnection:NearbyConnection{
	private var currentState:State = .initial
	private let urlsToSend:[URL]
	private var ukeyClientFinishMsgData:Data?
	private var queue:[OutgoingFileTransfer]=[]
	private var currentTransfer:OutgoingFileTransfer?
	public var delegate:OutboundNearbyConnectionDelegate?
	private var totalBytesToSend:Int64=0
	
	private var cancelled:Bool=false
	private let sharedText: SharedText?
	
	public var qrCodePrivateKey:P256.Signing.PrivateKey?
	
	enum State{
		case initial, sentUkeyClientInit, sentUkeyClientFinish, sentPairedKeyEncryption, sentPairedKeyResult, sentIntroduction, sendingFiles
	}
	
	init(connection: NWConnection, id: String, urlsToSend:[URL], text: String?){
		self.urlsToSend=urlsToSend
		self.sharedText = text.map(SharedText.init)
        super.init(connection: connection, id: id)
	}
	
	deinit {
		if let transfer=currentTransfer, let handle=transfer.handle{
			try? handle.close()
		}
		for transfer in queue{
			if let handle=transfer.handle{
				try? handle.close()
			}
		}
	}
	
	public func cancel(){
        dispatchQueue.async { self.cancelOnQueue() }
    }

    private func cancelOnQueue() {
        guard !connectionClosed else { return }
		cancelled=true
		if encryptionDone{
			var cancel=Sharing_Nearby_Frame()
			cancel.version = .v1
			cancel.v1=Sharing_Nearby_V1Frame()
			cancel.v1.type = .cancel
			try? sendTransferSetupFrame(cancel)
		}
		try? sendDisconnectionAndDisconnect()
	}
	
	override func connectionReady() {
		super.connectionReady()
		do{
			try sendConnectionRequest()
			try sendUkey2ClientInit()
		}catch{
			lastError=error
			protocolError()
		}
	}
	
	override func isServer() -> Bool {
		return false
	}
	
	override func processReceivedFrame(frameData: Data) {
		do{
			switch currentState {
			case .initial:
				protocolError()
			case .sentUkeyClientInit:
				try processUkey2ServerInit(frame: try Securegcm_Ukey2Message(serializedData: frameData), raw: frameData)
			case .sentUkeyClientFinish:
				try processConnectionResponse(frame: try Location_Nearby_Connections_OfflineFrame(serializedData: frameData))
			default:
				let smsg=try Securemessage_SecureMessage(serializedData: frameData)
				try decryptAndProcessReceivedSecureMessage(smsg)
			}
		}catch{
			if case NearbyError.ukey2=error{
			}else if currentState == .sentUkeyClientInit{
				sendUkey2Alert(type: .badMessage)
			}
			lastError=error
			protocolError()
		}
	}
	
	override func processTransferSetupFrame(_ frame: Sharing_Nearby_Frame) throws {
		if frame.hasV1 && frame.v1.hasType, case .cancel = frame.v1.type {
			try sendDisconnectionAndDisconnect()
			delegate?.outboundConnection(connection: self, failedWithError: NearbyError.canceled(reason: .userCanceled))
			return
		}
		switch currentState{
		case .sentPairedKeyEncryption:
			try processPairedKeyEncryption(frame: frame)
		case .sentPairedKeyResult:
			try processPairedKeyResult(frame: frame)
		case .sentIntroduction:
			try processConsent(frame: frame)
		case .sendingFiles:
			break
		default:
			assertionFailure("Unexpected state \(currentState)")
		}
	}
	
	override func handleConnectionClosure() {
        let interrupted = !connectionClosed && !cancelled
        super.handleConnectionClosure()
        if interrupted { delegate?.outboundConnection(connection: self, failedWithError: lastError ?? NearbyError.inputOutput) }
    }

    override func protocolError() {
		super.protocolError()
		delegate?.outboundConnection(connection: self, failedWithError: lastError ?? NearbyError.inputOutput)
	}
	
	private func sendConnectionRequest() throws {
		var frame=Location_Nearby_Connections_OfflineFrame()
		frame.version = .v1
		frame.v1=Location_Nearby_Connections_V1Frame()
		frame.v1.type = .connectionRequest
		frame.v1.connectionRequest=Location_Nearby_Connections_ConnectionRequestFrame()
		frame.v1.connectionRequest.endpointID=String(bytes: NearbyConnectionManager.shared.endpointID, encoding: .ascii)!
		frame.v1.connectionRequest.endpointName=Host.current().localizedName!
		let endpointInfo=EndpointInfo(name: Host.current().localizedName!, deviceType: .computer)
		frame.v1.connectionRequest.endpointInfo=endpointInfo.serialize()
		frame.v1.connectionRequest.mediums=[.wifiLan]
		sendFrameAsync(try frame.serializedData())
	}
	
	private func sendUkey2ClientInit() throws {
		
		var finishFrame=Securegcm_Ukey2Message()
		finishFrame.messageType = .clientFinish
		var finish=Securegcm_Ukey2ClientFinished()
		let pkey = KeyExchange.encode(privateKey.publicKey)
		finish.publicKey=try pkey.serializedData()
		finishFrame.messageData=try finish.serializedData()
		ukeyClientFinishMsgData=try finishFrame.serializedData()
		
		var frame=Securegcm_Ukey2Message()
		frame.messageType = .clientInit
		
		var clientInit=Securegcm_Ukey2ClientInit()
		clientInit.version=1
		clientInit.random=Data.randomData(length: 32)
		clientInit.nextProtocol="AES_256_CBC-HMAC_SHA256"
		var sha=SHA512()
		sha.update(data: ukeyClientFinishMsgData!)
		var commitment=Securegcm_Ukey2ClientInit.CipherCommitment()
		commitment.commitment=Data(sha.finalize())
		commitment.handshakeCipher = .p256Sha512
		clientInit.cipherCommitments.append(commitment)
		frame.messageData=try clientInit.serializedData()
		
		ukeyClientInitMsgData=try frame.serializedData()
		sendFrameAsync(ukeyClientInitMsgData!)
		currentState = .sentUkeyClientInit
	}
	
	private func processUkey2ServerInit(frame:Securegcm_Ukey2Message, raw:Data) throws{
		ukeyServerInitMsgData=raw
		guard frame.messageType == .serverInit else{
			sendUkey2Alert(type: .badMessageType)
			throw NearbyError.ukey2
		}
		let serverInit=try Securegcm_Ukey2ServerInit(serializedData: frame.messageData)
		guard serverInit.version==1 else{
			sendUkey2Alert(type: .badVersion)
			throw NearbyError.ukey2
		}
		guard serverInit.random.count==32 else{
			sendUkey2Alert(type: .badRandom)
			throw NearbyError.ukey2
		}
		guard serverInit.handshakeCipher == .p256Sha512 else{
			sendUkey2Alert(type: .badHandshakeCipher)
			throw NearbyError.ukey2
		}
		
		let serverKey=try Securemessage_GenericPublicKey(serializedData: serverInit.publicKey)
		try finalizeKeyExchange(peerKey: serverKey)
		sendFrameAsync(ukeyClientFinishMsgData!)
		currentState = .sentUkeyClientFinish
		
		var resp=Location_Nearby_Connections_OfflineFrame()
		resp.version = .v1
		resp.v1=Location_Nearby_Connections_V1Frame()
		resp.v1.type = .connectionResponse
		resp.v1.connectionResponse=Location_Nearby_Connections_ConnectionResponseFrame()
		resp.v1.connectionResponse.response = .accept
		resp.v1.connectionResponse.status=0
		resp.v1.connectionResponse.osInfo=Location_Nearby_Connections_OsInfo()
		resp.v1.connectionResponse.osInfo.type = .apple
		sendFrameAsync(try resp.serializedData())
		
		encryptionDone=true
		delegate?.outboundConnectionWasEstablished(connection: self)
	}
	
	private func processConnectionResponse(frame:Location_Nearby_Connections_OfflineFrame) throws{
		guard frame.version == .v1 else {throw NearbyError.protocolError("Unexpected offline frame version \(frame.version)")}
		guard frame.v1.type == .connectionResponse else {throw NearbyError.protocolError("Unexpected frame type \(frame.v1.type)")}
		guard frame.v1.connectionResponse.response == .accept else {throw NearbyError.protocolError("Connection was rejected by recipient")}
		
		var pairedEncryption=Sharing_Nearby_Frame()
		pairedEncryption.version = .v1
		pairedEncryption.v1=Sharing_Nearby_V1Frame()
		pairedEncryption.v1.type = .pairedKeyEncryption
		pairedEncryption.v1.pairedKeyEncryption=Sharing_Nearby_PairedKeyEncryptionFrame()
		pairedEncryption.v1.pairedKeyEncryption.secretIDHash=Data.randomData(length: 6)
		pairedEncryption.v1.pairedKeyEncryption.signedData=Data.randomData(length: 72)
		if let qrKey=qrCodePrivateKey{
			let signature = try qrKey.signature(for: authKey!.data())
            pairedEncryption.v1.pairedKeyEncryption.qrCodeHandshakeData = signature.rawRepresentation
		}
		try sendTransferSetupFrame(pairedEncryption)
		
		currentState = .sentPairedKeyEncryption
	}
	
	private func processPairedKeyEncryption(frame:Sharing_Nearby_Frame) throws{
		guard frame.hasV1, frame.v1.hasPairedKeyEncryption else { throw NearbyError.requiredFieldMissing("sharingNearbyFrame.v1.pairedKeyEncryption") }
		var pairedResult=Sharing_Nearby_Frame()
		pairedResult.version = .v1
		pairedResult.v1=Sharing_Nearby_V1Frame()
		pairedResult.v1.type = .pairedKeyResult
		pairedResult.v1.pairedKeyResult=Sharing_Nearby_PairedKeyResultFrame()
		pairedResult.v1.pairedKeyResult.status = .unable
		try sendTransferSetupFrame(pairedResult)
		currentState = .sentPairedKeyResult
	}
	
	private func processPairedKeyResult(frame:Sharing_Nearby_Frame) throws{
		guard frame.hasV1, frame.v1.hasPairedKeyResult else { throw NearbyError.requiredFieldMissing("sharingNearbyFrame.v1.pairedKeyResult") }
		
		var introduction=Sharing_Nearby_Frame()
		introduction.version = .v1
		introduction.v1.type = .introduction
		if let sharedText {
            introduction.v1.introduction.textMetadata.append(sharedText.metadata)
        }else{
			var names = Set<String>()
            for url in urlsToSend{
				guard url.isFileURL else {continue}
				var meta=Sharing_Nearby_FileMetadata()
				let name = OutboundNearbyConnection.sanitizeFileName(name: url.lastPathComponent)
                let stem = (name as NSString).deletingPathExtension
                let ext = (name as NSString).pathExtension
                var candidate = name
                var index = 2
                while !names.insert(candidate.lowercased()).inserted {
                    candidate = stem + " (\(index))" + (ext.isEmpty ? "" : "." + ext)
                    index += 1
                }
                meta.name = candidate
				let attrs=try FileManager.default.attributesOfItem(atPath: url.path)
				meta.size=(attrs[FileAttributeKey.size] as! NSNumber).int64Value
				let typeID=try? url.resourceValues(forKeys: [.typeIdentifierKey]).typeIdentifier
				meta.mimeType="application/octet-stream"
				if let typeID=typeID{
					if #available(macOS 11.0, *){
						let type=UTType(typeID)
						if let type=type, let mimeType=type.preferredMIMEType{
							meta.mimeType=mimeType
						}
					}else{
						if let mimeType=UTTypeCopyPreferredTagWithClass(typeID as CFString, kUTTagClassMIMEType){
							meta.mimeType=(mimeType.takeRetainedValue() as NSString) as String
						}
					}
				}
				if meta.mimeType.starts(with: "image/"){
					meta.type = .image
				}else if meta.mimeType.starts(with: "video/"){
					meta.type = .video
				}else if(meta.mimeType.starts(with: "audio/")){
					meta.type = .audio
				}else if(url.pathExtension.lowercased()=="apk"){
					meta.type = .androidApp
				}else{
					meta.type = .unknown
				}
				meta.payloadID=Int64.random(in: Int64.min...Int64.max)
				queue.append(OutgoingFileTransfer(url: url, payloadID: meta.payloadID, handle: nil, totalBytes: meta.size, currentOffset: 0))
				introduction.v1.introduction.fileMetadata.append(meta)
				totalBytesToSend+=meta.size
			}
		}
		try sendTransferSetupFrame(introduction)
		
		currentState = .sentIntroduction
	}
	
	private func processConsent(frame:Sharing_Nearby_Frame) throws{
		guard frame.version == .v1, frame.v1.type == .response else {throw NearbyError.requiredFieldMissing("sharingNearbyFrame.v1.type==response")}
		switch frame.v1.connectionResponse.status{
		case .accept:
			currentState = .sendingFiles
			meter.begin(sharedText?.metadata.size ?? totalBytesToSend)
			if let sharedText {
				try sendText(sharedText)
			}else{
				try sendNextFileChunk()
			}
		case .reject, .unknown:
			delegate?.outboundConnection(connection: self, failedWithError: NearbyError.canceled(reason: .userRejected))
			try sendDisconnectionAndDisconnect()
		case .notEnoughSpace:
			delegate?.outboundConnection(connection: self, failedWithError: NearbyError.canceled(reason: .notEnoughSpace))
			try sendDisconnectionAndDisconnect()
		case .timedOut:
			delegate?.outboundConnection(connection: self, failedWithError: NearbyError.canceled(reason: .timedOut))
			try sendDisconnectionAndDisconnect()
		case .unsupportedAttachmentType:
			delegate?.outboundConnection(connection: self, failedWithError: NearbyError.canceled(reason: .unsupportedType))
			try sendDisconnectionAndDisconnect()
		}
	}
	
	private func sendText(_ text: SharedText) throws{
		try sendBytesPayload(data: text.data, id: text.metadata.payloadID)
        meter.advance(text.data.count)
		delegate?.outboundConnectionTransferFinished(connection: self)
		try sendDisconnectionAndDisconnect()
	}
	
    // Only this connection's serial queue changes offsets and frame sequence numbers.
    // Keep at most three chunks in Network.framework, including the EOF marker.
    private var inFlight = 0
    private var chunkSize = 256 * 1024
    private var draining = false

    private func sendNextFileChunk() throws {
        guard !cancelled, !connectionClosed else { return }
        while inFlight < 3 {
            if draining {
                guard inFlight == 0 else { return }
                draining = false
                try currentTransfer?.handle?.close()
                currentTransfer = nil
            }
            if currentTransfer == nil {
                guard !queue.isEmpty else {
                    try sendDisconnectionAndDisconnect()
                    delegate?.outboundConnectionTransferFinished(connection: self)
                    return
                }
                var next = queue.removeFirst()
                next.handle = try FileHandle(forReadingFrom: next.url)
                currentTransfer = next
            }
            guard var file = currentTransfer, let handle = file.handle else { throw NearbyError.inputOutput }
            let remaining = file.totalBytes - file.currentOffset
            let eof = remaining == 0
            let data: Data
            if eof {
                data = Data()
                draining = true
            } else {
                let count = min(chunkSize, Int(remaining))
                guard let bytes = try handle.read(upToCount: count), !bytes.isEmpty else {
                    throw NearbyError.inputOutput
                }
                data = bytes
            }
            var frame = Location_Nearby_Connections_OfflineFrame()
            frame.version = .v1
            frame.v1.type = .payloadTransfer
            var transfer = Location_Nearby_Connections_PayloadTransferFrame()
            transfer.packetType = .data
            transfer.payloadChunk.offset = file.currentOffset
            transfer.payloadChunk.flags = eof ? 1 : 0
            if !eof { transfer.payloadChunk.body = data }
            transfer.payloadHeader.id = file.payloadID
            transfer.payloadHeader.type = .file
            transfer.payloadHeader.totalSize = file.totalBytes
            transfer.payloadHeader.isSensitive = false
            frame.v1.payloadTransfer = transfer
            let count = data.count
            file.currentOffset += Int64(count)
            currentTransfer = file
            inFlight += 1
            let queuedAt = ProcessInfo.processInfo.systemUptime
            try encryptAndSendOfflineFrame(frame) { [weak self] in
                guard let self, !self.cancelled, !self.connectionClosed else { return }
                self.inFlight -= 1
                if count > 0 {
                    self.meter.advance(count)
                    // Use smaller buffers under backpressure. Keep the original 512 KiB ceiling.
                    let delay = ProcessInfo.processInfo.systemUptime - queuedAt
                    if delay > 0.25 { self.chunkSize = max(64 * 1024, self.chunkSize / 2) }
                    else if delay < 0.06 { self.chunkSize = min(512 * 1024, self.chunkSize * 2) }
                }
                do { try self.sendNextFileChunk() }
                catch { self.lastError = error; self.protocolError() }
            }
        }
    }

	private static func sanitizeFileName(name:String)->String{
		return name.replacingOccurrences(of: "[\\/\\\\?%\\*:\\|\"<>=]", with: "_", options: .regularExpression)
	}
}

fileprivate struct OutgoingFileTransfer{
	let url:URL
	let payloadID:Int64
	var handle:FileHandle?
	let totalBytes:Int64
	var currentOffset:Int64
}

protocol OutboundNearbyConnectionDelegate{
	func outboundConnectionWasEstablished(connection:OutboundNearbyConnection)
	func outboundConnection(connection:OutboundNearbyConnection, failedWithError:Error)
	func outboundConnectionTransferFinished(connection:OutboundNearbyConnection)
}
