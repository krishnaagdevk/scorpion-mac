// Sends the Mac's sound to the speakers and to BlackHole at the same time, so InterviewNote can hear it.
//   swift scripts/mac-audio-route.swift on     make the combined output and use it
//   swift scripts/mac-audio-route.swift off    go back to the normal output
//   swift scripts/mac-audio-route.swift check  exit 0 when BlackHole is there
import CoreAudio
import Foundation

let combinedUID = "com.interviewnote.combined-output"
let system = AudioObjectID(kAudioObjectSystemObject)

func address(_ selector: AudioObjectPropertySelector, _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> AudioObjectPropertyAddress {
  AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: 0)
}
func devices() -> [AudioDeviceID] {
  var where_ = address(kAudioHardwarePropertyDevices), size: UInt32 = 0
  AudioObjectGetPropertyDataSize(system, &where_, 0, nil, &size)
  var ids = [AudioDeviceID](repeating: 0, count: Int(size) / MemoryLayout<AudioDeviceID>.size)
  AudioObjectGetPropertyData(system, &where_, 0, nil, &size, &ids)
  return ids
}
func text(_ id: AudioDeviceID, _ selector: AudioObjectPropertySelector) -> String {
  var where_ = address(selector), size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size), value: Unmanaged<CFString>?
  guard AudioObjectGetPropertyData(id, &where_, 0, nil, &size, &value) == noErr else { return "" }
  return value?.takeRetainedValue() as String? ?? ""
}
func number(_ id: AudioDeviceID, _ selector: AudioObjectPropertySelector) -> UInt32 {
  var where_ = address(selector), size = UInt32(4), value: UInt32 = 0
  AudioObjectGetPropertyData(id, &where_, 0, nil, &size, &value)
  return value
}
func hasOutput(_ id: AudioDeviceID) -> Bool {
  var where_ = address(kAudioDevicePropertyStreams, kAudioObjectPropertyScopeOutput), size: UInt32 = 0
  return AudioObjectGetPropertyDataSize(id, &where_, 0, nil, &size) == noErr && size > 0
}
func uid(_ id: AudioDeviceID) -> String { text(id, kAudioDevicePropertyDeviceUID) }
func stop(_ message: String) -> Never { FileHandle.standardError.write((message + "\n").data(using: .utf8)!); exit(1) }
func use(_ id: AudioDeviceID) {
  var where_ = address(kAudioHardwarePropertyDefaultOutputDevice), value = id
  guard AudioObjectSetPropertyData(system, &where_, 0, nil, 4, &value) == noErr else { stop("macOS did not switch the sound output.") }
}

let blackHole = devices().first { text($0, kAudioObjectPropertyName).lowercased().contains("blackhole") }
let combined = devices().first { uid($0) == combinedUID }
let current = number(system, kAudioHardwarePropertyDefaultOutputDevice)
let isReal = { (id: AudioDeviceID) in
  id != blackHole && id != combined && hasOutput(id) && number(id, kAudioDevicePropertyTransportType) != kAudioDeviceTransportTypeAggregate
}
let builtIn = { devices().first { isReal($0) && number($0, kAudioDevicePropertyTransportType) == kAudioDeviceTransportTypeBuiltIn } ?? devices().first(where: isReal) }

switch CommandLine.arguments.dropFirst().first ?? "on" {
case "check":
  exit(blackHole == nil ? 1 : 0)
case "off":
  if current == combined, let output = builtIn() { use(output) }
  if let combined = combined { AudioHardwareDestroyAggregateDevice(combined) }
  print("Sound goes to the normal output again.")
default:
  guard let blackHole = blackHole else { stop("BlackHole is not installed.") }
  guard let output = isReal(current) ? current : builtIn() else { stop("No speakers or headphones found.") }
  if let combined = combined { use(output); AudioHardwareDestroyAggregateDevice(combined) }
  let parts: [[String: Any]] = [
    [kAudioSubDeviceUIDKey: uid(output)],
    [kAudioSubDeviceUIDKey: uid(blackHole), kAudioSubDeviceDriftCompensationKey: 1],
  ]
  let description: [String: Any] = [
    kAudioAggregateDeviceNameKey: "Speakers + InterviewNote",
    kAudioAggregateDeviceUIDKey: combinedUID,
    kAudioAggregateDeviceMainSubDeviceKey: uid(output),
    kAudioAggregateDeviceIsStackedKey: 1, // the same sound to every part
    kAudioAggregateDeviceSubDeviceListKey: parts,
  ]
  var made: AudioDeviceID = 0
  guard AudioHardwareCreateAggregateDevice(description as CFDictionary, &made) == noErr else { stop("macOS did not make the combined output.") }
  Thread.sleep(forTimeInterval: 1) // it is not usable the moment it is made
  use(made)
  print("Sound now goes to \(text(output, kAudioObjectPropertyName)) and to InterviewNote.")
}
