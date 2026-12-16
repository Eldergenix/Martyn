import AVFoundation
import Foundation
import Speech

// One recording per process. Read mono 16 kHz signed PCM from stdin so neither
// the encoded recording nor the decoded audio needs a temporary file.
@main
struct Dictation {
    static func main() async {
        guard SpeechTranscriber.isAvailable else { exit(2) }
        if CommandLine.arguments.dropFirst().first == "--languages" {
            let languages = await SpeechTranscriber.supportedLocales.compactMap { $0.language.languageCode?.identifier }
            print(Set(languages).sorted().joined(separator: " "))
            return
        }
        let requested = CommandLine.arguments.dropFirst().first.map { Locale(identifier: $0) } ?? Locale.current
        guard let locale = await SpeechTranscriber.supportedLocale(equivalentTo: requested) else { exit(3) }
        let transcriber = SpeechTranscriber(locale: locale, preset: .transcription)
        let data = FileHandle.standardInput.readDataToEndOfFile()
        guard !data.isEmpty, data.count <= 16_000 * 2 * 305, data.count.isMultiple(of: 2),
              let format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16_000,
                                         channels: 1, interleaved: false),
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(data.count / 2)),
              let samples = buffer.int16ChannelData?[0] else { exit(4) }
        buffer.frameLength = buffer.frameCapacity
        data.copyBytes(to: UnsafeMutableRawBufferPointer(start: samples, count: data.count))
        do {
            if let request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
                try await request.downloadAndInstall()
            }
        } catch { exit(5) }

        do {
            let analyzer = SpeechAnalyzer(modules: [transcriber])
            let input = AsyncStream<AnalyzerInput> { stream in
                stream.yield(AnalyzerInput(buffer: buffer))
                stream.finish()
            }
            let results = transcriber.results
            try await analyzer.start(inputSequence: input)
            try await analyzer.finalizeAndFinishThroughEndOfInput()
            var text = ""
            for try await result in results {
                text += String(result.text.characters)
            }
            print(text)
        } catch { exit(6) }
    }
}
