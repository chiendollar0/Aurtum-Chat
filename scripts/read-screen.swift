// In ra chữ đọc được trong một ảnh chụp màn hình: swift read-screen.swift <ảnh.png>
import AppKit
import Vision

guard let image = NSImage(contentsOfFile: CommandLine.arguments[1])?
  .cgImage(forProposedRect: nil, context: nil, hints: nil) else { fatalError("Không mở được ảnh") }
let request = VNRecognizeTextRequest()
request.recognitionLanguages = ["vi-VT", "en-US"]
try VNImageRequestHandler(cgImage: image).perform([request])
for line in request.results ?? [] { print(line.topCandidates(1).first?.string ?? "") }
